import { useSyncExternalStore } from "react";

import type { NavigationAction } from "./navigationShortcuts";

/**
 * Going back to the previous note (or screen) and forward again, like a
 * browser: every place the app opens (a note, the gallery, a folder) is an
 * entry of the window's history, and this keeps where the window is in it,
 * to know whether there's something to go back or forward to. The window's
 * history also holds the entries before the app (in a browser) and keeps the
 * ones after the current one, so neither says that by itself.
 *
 * The position is kept in each entry's `history.state`, and the last entry in
 * sessionStorage, so both survive reloading the window.
 */

const INDEX_KEY = "excalidrawNotesIndex";
export const NOTE_HISTORY_LAST_INDEX_KEY = "excalidraw-notes-history-last";

let index = 0;
let lastIndex = 0;
/** going back or forward, until the window gets there */
let isTraversing = false;
let traversal = 0;

type Snapshot = { canGoBack: boolean; canGoForward: boolean };
let snapshot: Snapshot = { canGoBack: false, canGoForward: false };
const listeners = new Set<() => void>();

const getIndexOf = (state: unknown) => {
  const value = (state as Record<string, unknown> | null)?.[INDEX_KEY];
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
};

const update = (newIndex: number, newLastIndex: number) => {
  index = newIndex;
  lastIndex = Math.max(newLastIndex, newIndex);
  try {
    window.sessionStorage.setItem(
      NOTE_HISTORY_LAST_INDEX_KEY,
      String(lastIndex),
    );
  } catch {
    // kept until the window is reloaded
  }
  const canGoBack = index > 0;
  const canGoForward = index < lastIndex;
  if (
    canGoBack !== snapshot.canGoBack ||
    canGoForward !== snapshot.canGoForward
  ) {
    snapshot = { canGoBack, canGoForward };
    listeners.forEach((listener) => listener());
  }
};

const readLastIndex = () => {
  try {
    const value = Number(
      window.sessionStorage.getItem(NOTE_HISTORY_LAST_INDEX_KEY),
    );
    return Number.isInteger(value) && value >= 0 ? value : 0;
  } catch {
    return 0;
  }
};

/** where the window is: called once, when the app starts */
export const initNoteHistory = () => {
  isTraversing = false;
  const current = getIndexOf(window.history.state);
  if (current === null) {
    // the app's first entry in this window
    window.history.replaceState(
      { ...(window.history.state ?? {}), [INDEX_KEY]: 0 },
      "",
    );
    update(0, 0);
  } else {
    // reloaded: the entries after this one are still there
    update(current, readLastIndex());
  }
};

/** opens `url` as a new entry (dropping the ones after the current one) */
export const pushNoteHistory = (url: URL | string) => {
  window.history.pushState({ [INDEX_KEY]: index + 1 }, "", url);
  update(index + 1, index + 1);
};

/** shows `url` in place of the current entry */
export const replaceNoteHistory = (url: URL | string) => {
  window.history.replaceState({ [INDEX_KEY]: index }, "", url);
};

/**
 * The window moved in its history (back, forward, or the app's own
 * `popstate` after opening something): updates where it is, and returns
 * whether it went back (-1), forward (1), or nowhere (0).
 */
export const onNoteHistoryPopState = (): -1 | 0 | 1 => {
  isTraversing = false;
  const newIndex = getIndexOf(window.history.state);
  if (newIndex === null) {
    return 0;
  }
  const direction = Math.sign(newIndex - index) as -1 | 0 | 1;
  update(newIndex, lastIndex);
  return direction;
};

export const canGoBack = () => index > 0;
export const canGoForward = () => index < lastIndex;

/**
 * Goes back (-1) or forward (1), after `beforeLeave` (saving the open note).
 * Returns whether there was somewhere to go.
 */
export const goInNoteHistory = async (
  direction: -1 | 1,
  beforeLeave?: () => Promise<void> | void,
) => {
  if (isTraversing || !(direction < 0 ? canGoBack() : canGoForward())) {
    return false;
  }
  isTraversing = true;
  const current = ++traversal;
  try {
    await beforeLeave?.();
  } catch (error) {
    console.error("Failed to save before leaving", error);
  }
  window.history.go(direction);
  // in case the window doesn't move (no `popstate`)
  setTimeout(() => {
    if (traversal === current) {
      isTraversing = false;
    }
  }, 1000);
  return true;
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** whether there's somewhere to go back and forward to */
export const useNoteHistory = () =>
  useSyncExternalStore(subscribe, () => snapshot);

/**
 * Goes back to the previous note (or screen), or forward again, saving the
 * open note first (the editor sets `excalidrawNotesBeforeClose`).
 */
export const goBackOrForward = (action: NavigationAction) =>
  goInNoteHistory(action === "back" ? -1 : 1, async () => {
    // a text being written (or a title being renamed) is kept when it loses
    // the focus: before the note is saved
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await window.excalidrawNotesBeforeClose?.();
  });
