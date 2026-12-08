/**
 * Links between notes written in the texts of the drawings: `@Note title`
 * (or `@note-title`). Shared by the app, which draws them as links and opens
 * them (see `notes/noteLinks.ts`), and by the server, which finds the notes
 * that mention a note (see `backlinks.mts`). Pure functions, no DOM.
 *
 * A link picked from the suggestions shown while typing `@` also remembers
 * which note it points to (a `NoteLinkRef`, in the text element's
 * `customData.noteLinks`).
 */

/** what a link needs to know about a note */
export type NoteLinkTarget = {
  id: string;
  title: string;
  folderId: string | null;
  updatedAt: number;
};

/** a link picked from the suggestions: `@label` points to `noteId` */
export type NoteLinkRef = { label: string; noteId: string };

/** the picked links stored in a text element's `customData` (bad ones dropped) */
export const parseNoteLinkRefs = (refs: unknown): NoteLinkRef[] =>
  Array.isArray(refs)
    ? refs.filter(
        (ref): ref is NoteLinkRef =>
          !!ref &&
          typeof ref.label === "string" &&
          !!ref.label.trim() &&
          typeof ref.noteId === "string",
      )
    : [];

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
export const normalizeForMatch = (text: string) =>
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
