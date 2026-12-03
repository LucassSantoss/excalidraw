import {
  checkNavigationShortcut,
  findShortcutConflict,
  formatNavigationShortcut,
  getDefaultNavigationShortcut,
  getNavigationActionForKey,
  getNavigationActionForMouseButton,
  getNavigationShortcut,
  getSideMouseButtonForKey,
  NAVIGATION_SHORTCUT_STORAGE_KEYS,
  resetNavigationShortcutCache,
  setNavigationShortcut,
} from "../notes/navigationShortcuts";
import {
  resetSearchShortcutCache,
  setSearchShortcut,
} from "../notes/searchShortcut";

import type { Shortcut } from "../notes/searchShortcut";

/** going back and forward between notes: the mouse's side buttons or keys */

const shortcut = (code: string, modifiers: Partial<Shortcut> = {}) => ({
  code,
  meta: false,
  ctrl: false,
  alt: false,
  shift: false,
  ...modifiers,
});

const keydown = (code: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { code, ...init });

beforeEach(() => {
  localStorage.clear();
  resetSearchShortcutCache();
  resetNavigationShortcutCache();
});

describe("navigation shortcuts", () => {
  it("are ⇧⌘[ and ⇧⌘] by default (Ctrl+Alt+[ and Ctrl+Alt+] off the Mac)", () => {
    expect(getDefaultNavigationShortcut("back", true)).toEqual(
      shortcut("BracketLeft", { meta: true, shift: true }),
    );
    expect(getDefaultNavigationShortcut("forward", true)).toEqual(
      shortcut("BracketRight", { meta: true, shift: true }),
    );
    expect(getDefaultNavigationShortcut("back", false)).toEqual(
      shortcut("BracketLeft", { ctrl: true, alt: true }),
    );
    expect(getDefaultNavigationShortcut("forward", false)).toEqual(
      shortcut("BracketRight", { ctrl: true, alt: true }),
    );
    // free in the editor, on the Mac and off it
    for (const isMac of [true, false]) {
      for (const action of ["back", "forward"] as const) {
        expect(
          checkNavigationShortcut(
            action,
            getDefaultNavigationShortcut(action, isMac),
            isMac,
          ),
        ).toEqual({ valid: true });
      }
    }

    // the tests don't run on a Mac
    expect(
      getNavigationActionForKey(
        keydown("BracketLeft", { ctrlKey: true, altKey: true }),
      ),
    ).toBe("back");
    expect(
      getNavigationActionForKey(
        keydown("BracketRight", { ctrlKey: true, altKey: true }),
      ),
    ).toBe("forward");
    // Ctrl+[ (send backward) and Ctrl+← (flowchart) stay the editor's
    expect(
      getNavigationActionForKey(keydown("BracketLeft", { ctrlKey: true })),
    ).toBeNull();
    expect(
      getNavigationActionForKey(keydown("ArrowLeft", { ctrlKey: true })),
    ).toBeNull();
    // no mouse button until one is picked in the settings
    for (const button of [0, 1, 2, 3, 4]) {
      expect(getNavigationActionForMouseButton(button)).toBeNull();
    }
  });

  it("formats mouse buttons and keys", () => {
    expect(formatNavigationShortcut({ mouseButton: 3 })).toBe("Mouse: voltar");
    expect(formatNavigationShortcut({ mouseButton: 4 })).toBe("Mouse: avançar");
    expect(
      formatNavigationShortcut(shortcut("ArrowLeft", { meta: true }), true),
    ).toBe("⌘←");
    expect(
      formatNavigationShortcut(shortcut("ArrowRight", { alt: true }), false),
    ).toBe("Alt+→");
  });

  it("can be changed to the mouse's side buttons, and saved", () => {
    setNavigationShortcut("back", { mouseButton: 3 });
    expect(getNavigationActionForMouseButton(3)).toBe("back");
    // Ctrl+Alt+[ doesn't go back anymore, Ctrl+Alt+] still goes forward
    expect(
      getNavigationActionForKey(
        keydown("BracketLeft", { ctrlKey: true, altKey: true }),
      ),
    ).toBeNull();
    expect(
      getNavigationActionForKey(
        keydown("BracketRight", { ctrlKey: true, altKey: true }),
      ),
    ).toBe("forward");

    resetNavigationShortcutCache();
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });

    // the default isn't stored
    setNavigationShortcut("back", getDefaultNavigationShortcut("back"));
    expect(
      localStorage.getItem(NAVIGATION_SHORTCUT_STORAGE_KEYS.back),
    ).toBeNull();
  });

  it("can swap the side buttons", () => {
    setNavigationShortcut("back", { mouseButton: 4 });
    setNavigationShortcut("forward", { mouseButton: 3 });
    resetNavigationShortcutCache();
    expect(getNavigationActionForMouseButton(4)).toBe("back");
    expect(getNavigationActionForMouseButton(3)).toBe("forward");
  });

  it("takes ⌘[ and ⌘] for the side buttons on the Mac (sent by mouse apps)", () => {
    const meta = { metaKey: true };
    expect(getSideMouseButtonForKey(keydown("BracketLeft", meta), true)).toBe(
      3,
    );
    expect(getSideMouseButtonForKey(keydown("BracketRight", meta), true)).toBe(
      4,
    );
    // not ⇧⌘[ (the default), nor ⌘[ off the Mac, nor [ alone
    expect(
      getSideMouseButtonForKey(
        keydown("BracketLeft", { metaKey: true, shiftKey: true }),
        true,
      ),
    ).toBeNull();
    expect(
      getSideMouseButtonForKey(keydown("BracketLeft", meta), false),
    ).toBeNull();
    expect(getSideMouseButtonForKey(keydown("BracketLeft"), true)).toBeNull();
    // the Back and Forward keys of some mice and keyboards, everywhere
    for (const isMac of [true, false]) {
      expect(getSideMouseButtonForKey(keydown("BrowserBack"), isMac)).toBe(3);
      expect(getSideMouseButtonForKey(keydown("BrowserForward"), isMac)).toBe(
        4,
      );
    }

    // they go back and forward only when the side buttons do
    expect(getNavigationActionForKey(keydown("BracketLeft", meta), true)).toBe(
      null,
    );
    setNavigationShortcut("back", { mouseButton: 3 });
    setNavigationShortcut("forward", { mouseButton: 4 });
    expect(getNavigationActionForKey(keydown("BracketLeft", meta), true)).toBe(
      "back",
    );
    expect(getNavigationActionForKey(keydown("BracketRight", meta), true)).toBe(
      "forward",
    );
    expect(getNavigationActionForKey(keydown("BrowserBack"), false)).toBe(
      "back",
    );
    // swapped buttons: ⌘[ is still the back button, now going forward
    setNavigationShortcut("back", { mouseButton: 4 });
    setNavigationShortcut("forward", { mouseButton: 3 });
    expect(getNavigationActionForKey(keydown("BracketLeft", meta), true)).toBe(
      "forward",
    );
  });

  it("says on the Mac what ⌘[ and ⌘] did in the editor", () => {
    expect(checkNavigationShortcut("back", { mouseButton: 3 }, true)).toEqual({
      valid: true,
      warning:
        "⌘[, que apps de mouse como o Logi Options+ mandam no lugar do botão, também volta para a nota anterior (no editor, era enviar para trás).",
    });
    expect(
      checkNavigationShortcut("forward", { mouseButton: 4 }, true),
    ).toEqual({
      valid: true,
      warning:
        "⌘], que apps de mouse como o Logi Options+ mandam no lugar do botão, também avança para a nota seguinte (no editor, era trazer para a frente).",
    });
    expect(checkNavigationShortcut("back", { mouseButton: 3 }, false)).toEqual({
      valid: true,
    });
  });

  it("ignores broken or unusable stored values", () => {
    localStorage.setItem(NAVIGATION_SHORTCUT_STORAGE_KEYS.back, "{broken");
    localStorage.setItem(
      NAVIGATION_SHORTCUT_STORAGE_KEYS.forward,
      JSON.stringify({ mouseButton: 0 }),
    );
    expect(getNavigationShortcut("back")).toEqual(
      getDefaultNavigationShortcut("back"),
    );
    expect(getNavigationShortcut("forward")).toEqual(
      getDefaultNavigationShortcut("forward"),
    );

    // a key without modifier would get in the way of typing
    localStorage.setItem(
      NAVIGATION_SHORTCUT_STORAGE_KEYS.back,
      JSON.stringify(shortcut("KeyB")),
    );
    resetNavigationShortcutCache();
    expect(getNavigationShortcut("back")).toEqual(
      getDefaultNavigationShortcut("back"),
    );
  });

  it("checks keys like the search shortcut, with its own warning", () => {
    expect(checkNavigationShortcut("back", { mouseButton: 4 })).toEqual({
      valid: true,
    });
    expect(
      checkNavigationShortcut("back", shortcut("ArrowLeft"), true).valid,
    ).toBe(false);
    expect(
      checkNavigationShortcut("back", shortcut("KeyQ", { meta: true }), true),
    ).toEqual({
      valid: false,
      error: "⌘Q já é usado para sair do app. Escolha outro atalho.",
    });
    expect(
      checkNavigationShortcut(
        "back",
        shortcut("BracketLeft", { meta: true }),
        true,
      ),
    ).toEqual({
      valid: true,
      warning:
        "No editor, ⌘[ era enviar para trás: agora ele volta para a nota anterior.",
    });
    expect(
      checkNavigationShortcut(
        "forward",
        shortcut("ArrowRight", { meta: true }),
        true,
      ),
    ).toEqual({
      valid: true,
      warning:
        "No editor, ⌘→ era criar um fluxograma à direita: agora ele avança para a nota seguinte.",
    });
  });

  it("finds which of the app's actions already uses a shortcut", () => {
    setSearchShortcut(shortcut("KeyP", { meta: true, ctrl: false }));
    expect(findShortcutConflict(shortcut("KeyP", { meta: true }), "back")).toBe(
      "search",
    );
    const ctrlAlt = { ctrl: true, alt: true };
    expect(
      findShortcutConflict(shortcut("BracketRight", ctrlAlt), "back"),
    ).toBe("forward");
    expect(
      findShortcutConflict(shortcut("BracketLeft", ctrlAlt), "back"),
    ).toBeNull();
    expect(
      findShortcutConflict(shortcut("BracketLeft", ctrlAlt), "search"),
    ).toBe("back");
    setNavigationShortcut("forward", { mouseButton: 4 });
    expect(findShortcutConflict({ mouseButton: 4 }, "back")).toBe("forward");
    expect(findShortcutConflict({ mouseButton: 3 }, "back")).toBeNull();
  });
});
