import { setTextLinkResolver } from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import {
  createNoteLinkIndex,
  findNoteMentions,
  normalizeForMatch,
  parseNoteLinkRefs,
  slugifyNoteTitle,
} from "../notes-server/domain/noteMentions.mts";

import { findElementTextUrls } from "./textUrls";

import type {
  NoteLinkIndex,
  NoteLinkRef,
  NoteLinkTarget,
  NoteMention,
} from "../notes-server/domain/noteMentions.mts";

/**
 * Links between notes: `@Note title` (or `@note-title`) written in a text of
 * a drawing links to that note (web addresses written there are links too,
 * see `textUrls.ts`). The editor draws it as a link (see
 * `textLinks.ts` in `@excalidraw/element`), and Cmd+click (macOS) or
 * Ctrl+click opens the note.
 *
 * A link picked from the suggestions shown while typing `@` also remembers
 * which note it points to, in the text element's `customData.noteLinks`: it
 * keeps working when that note is renamed, and points to the right one when
 * several notes have the same title.
 */

export { createNoteLinkIndex, findNoteMentions, slugifyNoteTitle };
export type { NoteLinkIndex, NoteLinkRef, NoteLinkTarget, NoteMention };

export const NOTE_LINKS_CUSTOM_DATA_KEY = "noteLinks";

/** the links picked from the suggestions, stored in the element */
export const getNoteLinkRefs = (
  element: Pick<ExcalidrawElement, "customData">,
): NoteLinkRef[] =>
  parseNoteLinkRefs(element.customData?.[NOTE_LINKS_CUSTOM_DATA_KEY]);

/** the links picked from the suggestions still written in the text */
export const pruneNoteLinkRefs = (
  text: string,
  refs: readonly NoteLinkRef[],
) => {
  const normalizedText = normalizeForMatch(text);
  const seen = new Set<string>();
  return refs.filter((ref) => {
    const key = `${normalizeForMatch(ref.label)}\u0000${ref.noteId}`;
    if (
      seen.has(key) ||
      !normalizedText.includes(`@${normalizeForMatch(ref.label)}`)
    ) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

/**
 * The suggestions for what's typed after `@`: titles starting with it first,
 * then titles containing it, most recently edited first (accents and case
 * ignored)
 */
export const suggestNotes = (
  query: string,
  notes: readonly NoteLinkTarget[],
  { excludeId, limit = 8 }: { excludeId?: string; limit?: number } = {},
) => {
  const slug = slugifyNoteTitle(query);
  const scored: { note: NoteLinkTarget; score: number }[] = [];
  for (const note of notes) {
    if (note.id === excludeId || !note.title.trim()) {
      continue;
    }
    const titleSlug = slugifyNoteTitle(note.title);
    const score = !slug
      ? 1
      : titleSlug.startsWith(slug)
      ? 0
      : titleSlug.includes(slug)
      ? 1
      : null;
    if (score !== null) {
      scored.push({ note, score });
    }
  }
  return scored
    .sort((a, b) => a.score - b.score || b.note.updatedAt - a.note.updatedAt)
    .slice(0, limit)
    .map(({ note }) => note);
};

// ---------------------------------------------------------------------------
// the notes links can point to, shared by the editor and the gallery
// (thumbnails are drawn with the links too)

let currentIndex = createNoteLinkIndex([]);
let currentSignature = "";
const mentionCache = new WeakMap<
  ExcalidrawElement,
  { version: number; index: NoteLinkIndex; mentions: NoteMention[] }
>();
const listeners = new Set<() => void>();

/** the links to notes in a text element (cached per element version) */
export const getElementNoteMentions = (element: ExcalidrawTextElement) => {
  const cached = mentionCache.get(element);
  if (
    cached &&
    cached.version === element.version &&
    cached.index === currentIndex
  ) {
    return cached.mentions;
  }
  const mentions = element.text.includes("@")
    ? findNoteMentions(
        element.text.replace(/\r\n?/g, "\n"),
        currentIndex,
        getNoteLinkRefs(element),
      )
    : [];
  mentionCache.set(element, {
    version: element.version,
    index: currentIndex,
    mentions,
  });
  return mentions;
};

/** a link in a text of a drawing: to a note, or a web address */
export type TextLink =
  | { kind: "note"; start: number; end: number; mention: NoteMention }
  | { kind: "url"; start: number; end: number; url: string };

const textLinkCache = new WeakMap<
  ExcalidrawElement,
  { version: number; index: NoteLinkIndex; links: TextLink[] }
>();

/**
 * The links in a text element, sorted: its web addresses, and its links to
 * notes outside them (`https://example.com/@ideias` is one address). Cached
 * per element version.
 */
export const getElementTextLinks = (
  element: ExcalidrawTextElement,
): TextLink[] => {
  const cached = textLinkCache.get(element);
  if (
    cached &&
    cached.version === element.version &&
    cached.index === currentIndex
  ) {
    return cached.links;
  }
  const urls = findElementTextUrls(element);
  const links: TextLink[] = urls.map(({ start, end, url }) => ({
    kind: "url",
    start,
    end,
    url,
  }));
  for (const mention of getElementNoteMentions(element)) {
    if (
      !urls.some((url) => mention.start < url.end && url.start < mention.end)
    ) {
      links.push({
        kind: "note",
        start: mention.start,
        end: mention.end,
        mention,
      });
    }
  }
  links.sort((a, b) => a.start - b.start);
  textLinkCache.set(element, {
    version: element.version,
    index: currentIndex,
    links,
  });
  return links;
};

// web addresses are links before the notes are known too
setTextLinkResolver(getElementTextLinks);

export const noteLinkStore = {
  getIndex: () => currentIndex,
  getNotes: () => [...currentIndex.notes.values()],
  /** the notes links can point to; the editor redraws its links on its next
   * render if they changed */
  setNotes: (notes: readonly NoteLinkTarget[]) => {
    const signature = notes
      .map((note) => `${note.id}\u0000${note.title}\u0000${note.folderId}`)
      .join("\u0001");
    if (signature === currentSignature) {
      return false;
    }
    currentSignature = signature;
    currentIndex = createNoteLinkIndex(notes);
    setTextLinkResolver(getElementTextLinks);
    listeners.forEach((listener) => listener());
    return true;
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
