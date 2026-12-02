import { isDarwin } from "@excalidraw/common";
import { useSyncExternalStore } from "react";

import {
  checkShortcut,
  createStoredSetting,
  formatShortcut,
  getSearchShortcut,
  isSameShortcut,
  isShortcut,
  matchesShortcut,
  withCmd,
} from "./searchShortcut";

import type { Shortcut, ShortcutCheck } from "./searchShortcut";

/**
 * What goes back to the previous note (or screen) and forward again, like a
 * browser's ← and →: ⇧⌘[ and ⇧⌘] by default (Ctrl+Alt+[ and Ctrl+Alt+] on
 * Windows and Linux, where Ctrl+Shift+[ sends to back), which the user can
 * change in the settings, to other keys or to the mouse's side buttons. Not
 * Cmd+← and Cmd+→: they make flowcharts in the editor. Kept per computer, in
 * localStorage, like the search shortcut.
 */

/** the mouse's side buttons (`MouseEvent.button`): 3 is back, 4 forward */
export type SideMouseButton = 3 | 4;
export const MOUSE_BACK_BUTTON: SideMouseButton = 3;
export const MOUSE_FORWARD_BUTTON: SideMouseButton = 4;

export type MouseShortcut = { mouseButton: SideMouseButton };

export type NavigationShortcut = Shortcut | MouseShortcut;

export type NavigationAction = "back" | "forward";

export const NAVIGATION_ACTIONS: readonly NavigationAction[] = [
  "back",
  "forward",
];

export const NAVIGATION_SHORTCUT_STORAGE_KEYS: Record<
  NavigationAction,
  string
> = {
  back: "excalidraw-notes-back-shortcut",
  forward: "excalidraw-notes-forward-shortcut",
};

export const isSideMouseButton = (button: number): button is SideMouseButton =>
  button === MOUSE_BACK_BUTTON || button === MOUSE_FORWARD_BUTTON;

export const isMouseShortcut = (
  shortcut: NavigationShortcut,
): shortcut is MouseShortcut => "mouseButton" in shortcut;

/** ⇧⌘[ and ⇧⌘] (Ctrl+Alt+[ and Ctrl+Alt+] on Windows and Linux) */
export const getDefaultNavigationShortcut = (
  action: NavigationAction,
  isMac = isDarwin,
): NavigationShortcut =>
  withCmd(
    action === "back" ? "BracketLeft" : "BracketRight",
    isMac ? { shift: true } : { alt: true },
    isMac,
  );

/** e.g. "Mouse: voltar", "⌘←", "Alt+←" */
export const formatNavigationShortcut = (
  shortcut: NavigationShortcut,
  isMac = isDarwin,
) =>
  isMouseShortcut(shortcut)
    ? shortcut.mouseButton === MOUSE_BACK_BUTTON
      ? "Mouse: voltar"
      : "Mouse: avançar"
    : formatShortcut(shortcut, isMac);

/** for tooltips: "botão lateral de voltar do mouse", "⌘←" */
export const describeNavigationShortcut = (
  shortcut: NavigationShortcut,
  isMac = isDarwin,
) =>
  isMouseShortcut(shortcut)
    ? shortcut.mouseButton === MOUSE_BACK_BUTTON
      ? "botão lateral de voltar do mouse"
      : "botão lateral de avançar do mouse"
    : formatShortcut(shortcut, isMac);

export const isSameNavigationShortcut = (
  a: NavigationShortcut,
  b: NavigationShortcut,
) => {
  if (isMouseShortcut(a) || isMouseShortcut(b)) {
    return (
      isMouseShortcut(a) &&
      isMouseShortcut(b) &&
      a.mouseButton === b.mouseButton
    );
  }
  return isSameShortcut(a, b);
};

// ----------------------------------------------------------------------------
// validation

/** what each of the app's shortcuts does, to say which one is taken */
const ACTION_DESCRIPTIONS = {
  search: "abrir a busca",
  back: "voltar",
  forward: "avançar",
} as const;

const WARNING_ACTIONS: Record<NavigationAction, string> = {
  back: "volta para a nota anterior",
  forward: "avança para a nota seguinte",
};

/**
 * The app's action already using this shortcut, other than `except`: the
 * search, going back or going forward.
 */
export const findShortcutConflict = (
  shortcut: NavigationShortcut,
  except: NavigationAction | "search",
): NavigationAction | "search" | null => {
  if (
    except !== "search" &&
    !isMouseShortcut(shortcut) &&
    isSameShortcut(shortcut, getSearchShortcut())
  ) {
    return "search";
  }
  return (
    NAVIGATION_ACTIONS.find(
      (action) =>
        action !== except &&
        isSameNavigationShortcut(shortcut, getNavigationShortcut(action)),
    ) ?? null
  );
};

export const describeConflict = (
  shortcut: NavigationShortcut,
  conflict: NavigationAction | "search",
  isMac = isDarwin,
) =>
  `${formatNavigationShortcut(shortcut, isMac)} já é o atalho de ${
    ACTION_DESCRIPTIONS[conflict]
  }. Troque aquele antes, ou escolha outro.`;

/** whether `shortcut` can go back (or forward), on its own */
export const checkNavigationShortcut = (
  action: NavigationAction,
  shortcut: NavigationShortcut,
  isMac = isDarwin,
): ShortcutCheck => {
  if (isMouseShortcut(shortcut)) {
    return { valid: true };
  }
  return checkShortcut(shortcut, isMac, WARNING_ACTIONS[action]);
};

// ----------------------------------------------------------------------------
// storage

const parseNavigationShortcut =
  (action: NavigationAction) =>
  (value: unknown): NavigationShortcut | null => {
    if (
      value &&
      typeof value === "object" &&
      "mouseButton" in value &&
      typeof value.mouseButton === "number" &&
      isSideMouseButton(value.mouseButton)
    ) {
      return { mouseButton: value.mouseButton };
    }
    if (
      isShortcut(value) &&
      checkNavigationShortcut(action, value).valid &&
      !isSameShortcut(value, getSearchShortcut())
    ) {
      return value;
    }
    return null;
  };

const settings = {
  back: createStoredSetting<NavigationShortcut>({
    key: NAVIGATION_SHORTCUT_STORAGE_KEYS.back,
    getDefault: () => getDefaultNavigationShortcut("back"),
    parse: parseNavigationShortcut("back"),
  }),
  forward: createStoredSetting<NavigationShortcut>({
    key: NAVIGATION_SHORTCUT_STORAGE_KEYS.forward,
    getDefault: () => getDefaultNavigationShortcut("forward"),
    parse: parseNavigationShortcut("forward"),
  }),
};

export const getNavigationShortcut = (action: NavigationAction) =>
  settings[action].get();

/** saves the shortcut (`null` restores the default) */
export const setNavigationShortcut = (
  action: NavigationAction,
  shortcut: NavigationShortcut | null,
) =>
  settings[action].set(
    shortcut && isDefaultNavigationShortcut(action, shortcut) ? null : shortcut,
  );

export const useNavigationShortcut = (action: NavigationAction) =>
  useSyncExternalStore(settings[action].subscribe, settings[action].get);

export const isDefaultNavigationShortcut = (
  action: NavigationAction,
  shortcut: NavigationShortcut,
) => isSameNavigationShortcut(shortcut, getDefaultNavigationShortcut(action));

// ----------------------------------------------------------------------------
// matching

/** the action the pressed keys go to, if any */
export const getNavigationActionForKey = (
  event: KeyboardEvent,
): NavigationAction | null =>
  NAVIGATION_ACTIONS.find((action) => {
    const shortcut = getNavigationShortcut(action);
    return !isMouseShortcut(shortcut) && matchesShortcut(event, shortcut);
  }) ?? null;

/** the action the pressed mouse button goes to, if any */
export const getNavigationActionForMouseButton = (
  button: number,
): NavigationAction | null =>
  NAVIGATION_ACTIONS.find((action) => {
    const shortcut = getNavigationShortcut(action);
    return isMouseShortcut(shortcut) && shortcut.mouseButton === button;
  }) ?? null;

/** for tests */
export const resetNavigationShortcutCache = () => {
  settings.back.reset();
  settings.forward.reset();
};
