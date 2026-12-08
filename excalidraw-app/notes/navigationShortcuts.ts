import { isDarwin } from "@excalidraw/common";
import { useSyncExternalStore } from "react";

import { getBacklinksShortcut } from "./backlinksShortcut";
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

/**
 * The keys that stand for the side buttons: on the Mac, mouse apps (Logi
 * Options+ and others) don't send the side buttons but the system's back and
 * forward keys, ⌘[ and ⌘] (as in Safari, Chrome or the Finder). Some mice and
 * keyboards also have Back and Forward keys of their own. These keys go back
 * and forward when a side button is the shortcut, and pressing them while
 * recording records the side button.
 */
export const getSideMouseButtonForKey = (
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
  >,
  isMac = isDarwin,
): SideMouseButton | null => {
  const noModifier =
    !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  if (noModifier && event.code === "BrowserBack") {
    return MOUSE_BACK_BUTTON;
  }
  if (noModifier && event.code === "BrowserForward") {
    return MOUSE_FORWARD_BUTTON;
  }
  if (
    isMac &&
    event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey
  ) {
    if (event.code === "BracketLeft") {
      return MOUSE_BACK_BUTTON;
    }
    if (event.code === "BracketRight") {
      return MOUSE_FORWARD_BUTTON;
    }
  }
  return null;
};

/**
 * Mouse apps on the Mac, like Mac Mouse Fix, don't send the side buttons to
 * the app either: they turn them into a "swipe between pages", which only the
 * macOS app gets (the window's `swipe`), and passes on to the page by calling
 * `window.excalidrawNotesSideButton(3 or 4)`. That sends this event on
 * `window`, with the side button as `detail`, for the shortcut recorder and
 * for going back and forward.
 */
export const SIDE_MOUSE_BUTTON_EVENT = "excalidraw-notes-side-button";

declare global {
  interface Window {
    excalidrawNotesSideButton?: (button: number) => void;
  }
}

/** lets the macOS app send the side buttons (see `SIDE_MOUSE_BUTTON_EVENT`) */
export const listenToSideMouseButtonsFromApp = () => {
  const send = (button: number) => {
    if (isSideMouseButton(button)) {
      window.dispatchEvent(
        new CustomEvent(SIDE_MOUSE_BUTTON_EVENT, { detail: button }),
      );
    }
  };
  window.excalidrawNotesSideButton = send;
  return () => {
    if (window.excalidrawNotesSideButton === send) {
      delete window.excalidrawNotesSideButton;
    }
  };
};

/** the side button sent by the macOS app, if the event is one */
export const getSideMouseButtonFromApp = (event: Event) =>
  event instanceof CustomEvent &&
  typeof event.detail === "number" &&
  isSideMouseButton(event.detail)
    ? event.detail
    : null;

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
  backlinks: "abrir as notas que citam a nota",
  back: "voltar",
  forward: "avançar",
} as const;

const WARNING_ACTIONS: Record<NavigationAction, string> = {
  back: "volta para a nota anterior",
  forward: "avança para a nota seguinte",
};

/** the app's actions that have a shortcut */
export type ShortcutAction = NavigationAction | "search" | "backlinks";

/**
 * The app's action already using this shortcut, other than `except`: the
 * search, the notes that mention the note, going back or going forward.
 */
export const findShortcutConflict = (
  shortcut: NavigationShortcut,
  except: ShortcutAction,
): ShortcutAction | null => {
  if (
    except !== "search" &&
    !isMouseShortcut(shortcut) &&
    isSameShortcut(shortcut, getSearchShortcut())
  ) {
    return "search";
  }
  if (
    except !== "backlinks" &&
    !isMouseShortcut(shortcut) &&
    isSameShortcut(shortcut, getBacklinksShortcut())
  ) {
    return "backlinks";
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
  conflict: ShortcutAction,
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
    if (!isMac) {
      return { valid: true };
    }
    // ⌘[ or ⌘] stand for the button: say what they did in the editor
    const keys = formatShortcut(
      withCmd(
        shortcut.mouseButton === MOUSE_BACK_BUTTON
          ? "BracketLeft"
          : "BracketRight",
        {},
        isMac,
      ),
      isMac,
    );
    return {
      valid: true,
      warning: `${keys}, que apps de mouse como o Logi Options+ mandam no lugar do botão, também ${
        WARNING_ACTIONS[action]
      } (no editor, era ${
        shortcut.mouseButton === MOUSE_BACK_BUTTON
          ? "enviar para trás"
          : "trazer para a frente"
      }).`,
    };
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
    if (isShortcut(value)) {
      // saved before ⌘[ and ⌘] stood for the side buttons (recorded from a
      // mouse app): they're the side button now
      const button = getSideMouseButtonForKey({
        code: value.code,
        metaKey: value.meta,
        ctrlKey: value.ctrl,
        altKey: value.alt,
        shiftKey: value.shift,
      });
      if (button !== null) {
        return { mouseButton: button };
      }
    }
    if (
      isShortcut(value) &&
      checkNavigationShortcut(action, value).valid &&
      !isSameShortcut(value, getSearchShortcut()) &&
      !isSameShortcut(value, getBacklinksShortcut())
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

/**
 * The action the pressed keys go to, if any: the keys chosen in the settings,
 * or the keys standing for a side button that was chosen (⌘[ and ⌘] on the
 * Mac, sent by mouse apps in place of the side buttons).
 */
export const getNavigationActionForKey = (
  event: KeyboardEvent,
  isMac = isDarwin,
): NavigationAction | null => {
  const action = NAVIGATION_ACTIONS.find((action) => {
    const shortcut = getNavigationShortcut(action);
    return !isMouseShortcut(shortcut) && matchesShortcut(event, shortcut);
  });
  if (action) {
    return action;
  }
  const button = getSideMouseButtonForKey(event, isMac);
  return button === null ? null : getNavigationActionForMouseButton(button);
};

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
