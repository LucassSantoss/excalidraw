import { toISODate } from "./dailyNotes";

import type { Backlink } from "./notesApi";

/**
 * The notes that mention the open note with `@` (its "backlinks"), listed by
 * the button next to its title (see `BacklinksButton.tsx`). Opening one goes
 * through the history, so going back returns to the note, where the list
 * picks the next one not opened yet: going through them one by one.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const shortDate = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
});

const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );

/**
 * When, next to each note: the day of a daily note ("hoje", "amanhã",
 * "ontem"…), when the others were last edited ("há 5 min", "ontem"…)
 */
export const describeBacklinkTime = (
  backlink: Pick<Backlink, "dailyDate" | "updatedAt">,
  now = new Date(),
) => {
  const today = toISODate(now);
  if (backlink.dailyDate) {
    const days = daysBetween(today, backlink.dailyDate);
    if (days === 0) {
      return "hoje";
    }
    if (days === 1) {
      return "amanhã";
    }
    if (days === -1) {
      return "ontem";
    }
    return days < 0 && days > -7
      ? `há ${-days} dias`
      : shortDate.format(new Date(`${backlink.dailyDate}T12:00:00`));
  }
  const minutes = Math.floor((now.getTime() - backlink.updatedAt) / 60000);
  if (minutes < 1) {
    return "agora";
  }
  if (minutes < 60) {
    return `há ${minutes} min`;
  }
  const edited = new Date(backlink.updatedAt);
  const days = daysBetween(toISODate(edited), today);
  if (days === 0) {
    return `há ${Math.floor(minutes / 60)} h`;
  }
  if (days === 1) {
    return "ontem";
  }
  return days < 7 ? `há ${days} dias` : shortDate.format(edited);
};

/** daily notes first (as the server sorts them), then the others */
export const groupBacklinks = (backlinks: readonly Backlink[]) => ({
  daily: backlinks.filter((backlink) => backlink.dailyDate),
  others: backlinks.filter((backlink) => !backlink.dailyDate),
});

// the notes opened from each note's list, in this window: going back, the list
// picks the next one
const openedFrom = new Map<string, Set<string>>();

export const markBacklinkOpened = (noteId: string, openedId: string) => {
  const opened = openedFrom.get(noteId) ?? new Set();
  opened.add(openedId);
  openedFrom.set(noteId, opened);
};

export const wasBacklinkOpened = (noteId: string, openedId: string) =>
  !!openedFrom.get(noteId)?.has(openedId);

/** where the list starts: the first note not opened from it yet */
export const getFirstUnopenedIndex = (
  noteId: string,
  backlinks: readonly Pick<Backlink, "id">[],
) => {
  const index = backlinks.findIndex(
    (backlink) => !wasBacklinkOpened(noteId, backlink.id),
  );
  return index === -1 ? 0 : index;
};

// the note just opened from a list, and the note it was opened from: it says
// so once it's open (a toast)
let lastOpened: { noteId: string; fromTitle: string } | null = null;

export const setOpenedFromBacklinks = (noteId: string, fromTitle: string) => {
  lastOpened = { noteId, fromTitle };
};

/** the title of the note it was opened from, once */
export const takeOpenedFromBacklinks = (noteId: string) => {
  const opened = lastOpened;
  lastOpened = null;
  return opened?.noteId === noteId ? opened.fromTitle : null;
};

/** for tests */
export const resetOpenedBacklinks = () => {
  openedFrom.clear();
  lastOpened = null;
};
