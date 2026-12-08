import { isDarwin } from "@excalidraw/common";
import { useSyncExternalStore } from "react";

import {
  checkShortcut,
  createStoredSetting,
  isSameShortcut,
  isShortcut,
  matchesShortcut,
  withCmd,
} from "./searchShortcut";

import type { Shortcut } from "./searchShortcut";

/**
 * What opens the list of notes that mention the open one (see
 * `BacklinksButton.tsx`): ⇧⌘B by default (Ctrl+Shift+B on Windows and
 * Linux), which the user can change in the settings. Kept per computer, in
 * localStorage, like the search shortcut.
 */

export const BACKLINKS_SHORTCUT_STORAGE_KEY =
  "excalidraw-notes-backlinks-shortcut";

/** what the shortcut does, for the warnings of `checkShortcut` */
export const BACKLINKS_ACTION = "abre as notas que citam esta";

export const getDefaultBacklinksShortcut = (isMac = isDarwin) =>
  withCmd("KeyB", { shift: true }, isMac);

const setting = createStoredSetting<Shortcut>({
  key: BACKLINKS_SHORTCUT_STORAGE_KEY,
  getDefault: () => getDefaultBacklinksShortcut(),
  parse: (value) =>
    isShortcut(value) && checkShortcut(value, isDarwin, BACKLINKS_ACTION).valid
      ? value
      : null,
});

export const getBacklinksShortcut = setting.get;

/** saves the shortcut (`null` restores the default) */
export const setBacklinksShortcut = (shortcut: Shortcut | null) =>
  setting.set(
    shortcut && isDefaultBacklinksShortcut(shortcut) ? null : shortcut,
  );

export const useBacklinksShortcut = () =>
  useSyncExternalStore(setting.subscribe, getBacklinksShortcut);

export const isDefaultBacklinksShortcut = (shortcut: Shortcut) =>
  isSameShortcut(shortcut, getDefaultBacklinksShortcut());

export const isBacklinksShortcutEvent = (event: KeyboardEvent) =>
  matchesShortcut(event, getBacklinksShortcut());

/** for tests */
export const resetBacklinksShortcutCache = setting.reset;
