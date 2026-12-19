/**
 * The map of the notes: every note, and a link from each note to the notes
 * it mentions with `@` in the texts of its drawing. Same rules as the links
 * the editor draws and the notes that mention a note (see `backlinks.mts`).
 */

import { createNoteLinkIndex, findNoteMentions } from "./noteMentions.mts";

import type { NoteWithMentionSources } from "./backlinks.mts";
import type { NoteSummary } from "./notes.mts";

export type NoteGraphNote = NoteSummary & {
  /** YYYY-MM-DD of daily notes */
  dailyDate: string | null;
};

export type NoteGraphLink = {
  /** the note with the `@` */
  source: string;
  /** the note it mentions */
  target: string;
  /** how many times */
  mentions: number;
  /**
   * written as a title other notes have too (typed, not picked from the
   * suggestions): it may mean any of them, so there's a link to each
   */
  ambiguous: boolean;
};

export type NoteGraph = { notes: NoteGraphNote[]; links: NoteGraphLink[] };

/**
 * The notes (the most recently edited first) and their links (one per pair
 * of notes and direction). A note mentioning itself isn't a link.
 */
export const buildNoteGraph = (
  notes: readonly NoteWithMentionSources[],
): NoteGraph => {
  const index = createNoteLinkIndex(notes.map(({ note }) => note));
  const links = new Map<string, NoteGraphLink>();
  for (const { note, sources } of notes) {
    for (const { text, refs } of sources) {
      for (const mention of findNoteMentions(text, index, refs)) {
        const ambiguous = mention.notes.length > 1;
        for (const target of mention.notes) {
          if (target.id === note.id) {
            continue;
          }
          const key = `${note.id}\n${target.id}`;
          const link = links.get(key);
          if (link) {
            link.mentions++;
            // one unambiguous mention is enough to be sure
            link.ambiguous &&= ambiguous;
          } else {
            links.set(key, {
              source: note.id,
              target: target.id,
              mentions: 1,
              ambiguous,
            });
          }
        }
      }
    }
  }
  return {
    notes: notes
      .map(({ note, dailyDate }) => ({ ...note, dailyDate }))
      .sort((a, b) => b.updatedAt - a.updatedAt),
    links: [...links.values()],
  };
};
