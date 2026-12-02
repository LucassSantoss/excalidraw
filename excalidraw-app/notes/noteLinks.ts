import { setTextLinkResolver } from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { findElementTextUrls } from "./textUrls";

import type { NoteSummary } from "./notesApi";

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

/** what a link needs to know about a note */
export type NoteLinkTarget = Pick<
  NoteSummary,
  "id" | "title" | "folderId" | "updatedAt"
>;

/** a link picked from the suggestions: `@label` points to `noteId` */
export type NoteLinkRef = { label: string; noteId: string };

export const NOTE_LINKS_CUSTOM_DATA_KEY = "noteLinks";

export type NoteMention = {
  /** where `@label` is in the text (`start`: the `@`) */
  start: number;
  end: number;
  /** what follows the `@`, as written */
  label: string;
  /** the notes it points to: one, or several with the same title */
  notes: NoteLinkTarget[];
};

/** case and accents ignored, any punctuation or spaces as a hyphen */
export const slugifyNoteTitle = (title: string) =>
  title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

/** case ignored, spaces (and line breaks: wrapped text) as one space */
const normalizeForMatch = (text: string) =>
  text.normalize("NFC").replace(/\s+/g, " ").toLowerCase().trim();

const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** what a slug written after `@` can't end with (`@note-title.`) */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}"'”’»…]+$/u;

export type NoteLinkIndex = {
  notes: ReadonlyMap<string, NoteLinkTarget>;
  /** normalized titles, longest first */
  titles: { key: string; notes: NoteLinkTarget[] }[];
  slugs: ReadonlyMap<string, NoteLinkTarget[]>;
};

const sortByRecent = (notes: NoteLinkTarget[]) =>
  notes.sort((a, b) => b.updatedAt - a.updatedAt);

export const createNoteLinkIndex = (
  notes: readonly NoteLinkTarget[],
): NoteLinkIndex => {
  const byTitle = new Map<string, NoteLinkTarget[]>();
  const slugs = new Map<string, NoteLinkTarget[]>();
  for (const note of notes) {
    const key = normalizeForMatch(note.title);
    if (!key) {
      continue;
    }
    byTitle.set(key, [...(byTitle.get(key) ?? []), note]);
    const slug = slugifyNoteTitle(note.title);
    if (slug) {
      slugs.set(slug, [...(slugs.get(slug) ?? []), note]);
    }
  }
  byTitle.forEach(sortByRecent);
  slugs.forEach(sortByRecent);
  return {
    notes: new Map(notes.map((note) => [note.id, note])),
    titles: [...byTitle]
      .map(([key, notes]) => ({ key, notes }))
      .sort((a, b) => b.key.length - a.key.length),
    slugs,
  };
};

/** the links picked from the suggestions, stored in the element */
export const getNoteLinkRefs = (
  element: Pick<ExcalidrawElement, "customData">,
): NoteLinkRef[] => {
  const refs = element.customData?.[NOTE_LINKS_CUSTOM_DATA_KEY];
  return Array.isArray(refs)
    ? refs.filter(
        (ref): ref is NoteLinkRef =>
          !!ref &&
          typeof ref.label === "string" &&
          !!ref.label.trim() &&
          typeof ref.noteId === "string",
      )
    : [];
};

/**
 * the length of the text starting at `start` that reads as `key` (case
 * ignored, any spaces or line breaks as one space), ending at a word
 * boundary; `null` if it doesn't
 */
const matchAt = (text: string, start: number, key: string) => {
  let t = start;
  let k = 0;
  while (k < key.length) {
    if (key[k] === " ") {
      if (t >= text.length || !/\s/.test(text[t])) {
        return null;
      }
      while (t < text.length && /\s/.test(text[t])) {
        t++;
      }
      k++;
      continue;
    }
    // compares a character at a time, so that both stay aligned
    const char = text
      .slice(t, t + 1)
      .normalize("NFC")
      .toLowerCase();
    if (char !== key[k]) {
      return null;
    }
    t++;
    k++;
  }
  if (t < text.length && WORD_CHAR.test(text[t])) {
    return null;
  }
  return t - start;
};

/**
 * The links to notes written in a text: `@` (at the start, or after
 * something other than a letter or digit: not in e-mail addresses) followed
 * by a note's title, or by its title as a slug (`@reuniao-semanal` for
 * "Reunião semanal"). The longest title wins (`@Ideias de app` over
 * `@Ideias`). Text that names no note isn't a link.
 */
export const findNoteMentions = (
  text: string,
  index: NoteLinkIndex,
  refs: readonly NoteLinkRef[] = [],
): NoteMention[] => {
  const mentions: NoteMention[] = [];
  // picked links whose note still exists, longest label first
  const refKeys = refs
    .filter((ref) => index.notes.has(ref.noteId))
    .map((ref) => ({
      key: normalizeForMatch(ref.label),
      note: index.notes.get(ref.noteId)!,
    }))
    .filter((ref) => ref.key)
    .sort((a, b) => b.key.length - a.key.length);

  let position = 0;
  while (position < text.length) {
    const at = text.indexOf("@", position);
    if (at === -1) {
      break;
    }
    position = at + 1;
    if (at > 0 && (WORD_CHAR.test(text[at - 1]) || text[at - 1] === "@")) {
      continue;
    }
    const start = at + 1;

    let length: number | null = null;
    let notes: NoteLinkTarget[] = [];

    for (const ref of refKeys) {
      const refLength = matchAt(text, start, ref.key);
      if (refLength !== null) {
        length = refLength;
        notes = [ref.note];
        break;
      }
    }
    for (const title of index.titles) {
      if (length !== null && title.key.length <= length) {
        break;
      }
      const titleLength = matchAt(text, start, title.key);
      if (titleLength !== null && (length === null || titleLength > length)) {
        length = titleLength;
        notes = title.notes;
        break;
      }
    }
    // the title as a slug, when longer (`@ideias-de-app`, not `@ideias`)
    const token = text
      .slice(start)
      .match(/^[^\s@]+/)?.[0]
      .replace(TRAILING_PUNCTUATION, "");
    const slugNotes = token && index.slugs.get(slugifyNoteTitle(token));
    if (token && slugNotes && (length === null || token.length > length)) {
      length = token.length;
      notes = slugNotes;
    }

    if (length !== null && notes.length) {
      mentions.push({
        start: at,
        end: start + length,
        label: text.slice(start, start + length),
        notes,
      });
      position = start + length;
    }
  }
  return mentions;
};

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
