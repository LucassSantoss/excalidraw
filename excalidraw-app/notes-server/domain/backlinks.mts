/**
 * The notes that mention a note: those with `@Its title` (or `@its-title`,
 * or a link picked from the suggestions) written in a text of their drawing.
 * Found when asked, from each note's texts with an `@` (see
 * `extractMentionSources`), with the same rules the editor uses to draw
 * those links (see `noteMentions.mts`).
 */

import {
  createNoteLinkIndex,
  findNoteMentions,
  parseNoteLinkRefs,
} from "./noteMentions.mts";

import type { NoteLinkRef } from "./noteMentions.mts";
import type { NoteSummary } from "./notes.mts";

/** a text of a drawing that may hold links to notes */
export type MentionSource = { text: string; refs: NoteLinkRef[] };

export type NoteWithMentionSources = {
  note: NoteSummary;
  /** YYYY-MM-DD of daily notes */
  dailyDate: string | null;
  sources: MentionSource[];
};

export type Backlink = NoteSummary & {
  dailyDate: string | null;
  /** how many times the note is mentioned in it */
  mentions: number;
  /** the text around the first mention, on one line */
  snippet: { before: string; mention: string; after: string };
  /**
   * the first mention is written as a title other notes have too (typed,
   * not picked from the suggestions), so it may mean one of them
   */
  ambiguous: boolean;
};

const SNIPPET_BEFORE = 40;
const SNIPPET_AFTER = 80;

/** the texts of a drawing with an `@`, and the links picked in each */
export const extractMentionSources = (elements: unknown[]): MentionSource[] =>
  elements.flatMap((element) => {
    const { type, isDeleted, text, originalText, customData } = element as {
      type?: string;
      isDeleted?: boolean;
      text?: unknown;
      originalText?: unknown;
      customData?: Record<string, unknown> | null;
    };
    const value = originalText ?? text;
    if (
      isDeleted ||
      type !== "text" ||
      typeof value !== "string" ||
      !value.includes("@")
    ) {
      return [];
    }
    return [
      {
        text: value.replace(/\r\n?/g, "\n"),
        refs: parseNoteLinkRefs(customData?.noteLinks),
      },
    ];
  });

/** the stored form of `extractMentionSources`, `[]` if unreadable */
export const parseMentionSources = (json: string): MentionSource[] => {
  try {
    const sources = JSON.parse(json);
    return Array.isArray(sources)
      ? sources.filter(
          (source): source is MentionSource =>
            !!source &&
            typeof source.text === "string" &&
            Array.isArray(source.refs),
        )
      : [];
  } catch {
    return [];
  }
};

const oneLine = (text: string) => text.replace(/\s+/g, " ");

const cutSnippet = (text: string, start: number, end: number) => {
  const from = Math.max(0, start - SNIPPET_BEFORE);
  const to = Math.min(text.length, end + SNIPPET_AFTER);
  return {
    before: `${from > 0 ? "…" : ""}${oneLine(text.slice(from, start))}`.replace(
      /^\s+/,
      "",
    ),
    mention: oneLine(text.slice(start, end)),
    after: `${oneLine(text.slice(end, to))}${
      to < text.length ? "…" : ""
    }`.replace(/\s+$/, ""),
  };
};

/**
 * The notes that mention `noteId`, the note itself left out: daily notes
 * first, the newest day first, then the others, the most recently edited
 * first.
 */
export const findBacklinks = (
  noteId: string,
  notes: readonly NoteWithMentionSources[],
): Backlink[] => {
  const index = createNoteLinkIndex(notes.map(({ note }) => note));
  const backlinks: Backlink[] = [];
  for (const { note, dailyDate, sources } of notes) {
    if (note.id === noteId) {
      continue;
    }
    let mentions = 0;
    let first: Pick<Backlink, "snippet" | "ambiguous"> | null = null;
    for (const { text, refs } of sources) {
      for (const mention of findNoteMentions(text, index, refs)) {
        if (!mention.notes.some((target) => target.id === noteId)) {
          continue;
        }
        mentions++;
        first ??= {
          snippet: cutSnippet(text, mention.start, mention.end),
          ambiguous: mention.notes.length > 1,
        };
      }
    }
    if (first) {
      backlinks.push({ ...note, dailyDate, mentions, ...first });
    }
  }
  return backlinks.sort((a, b) =>
    a.dailyDate || b.dailyDate
      ? (b.dailyDate ?? "").localeCompare(a.dailyDate ?? "")
      : b.updatedAt - a.updatedAt,
  );
};
