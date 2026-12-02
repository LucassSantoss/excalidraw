import {
  checkNavigationShortcut,
  findShortcutConflict,
  formatNavigationShortcut,
  getNavigationActionForKey,
  getNavigationActionForMouseButton,
  getNavigationShortcut,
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
  it("are the mouse's side buttons by default", () => {
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });
    expect(getNavigationShortcut("forward")).toEqual({ mouseButton: 4 });
    expect(getNavigationActionForMouseButton(3)).toBe("back");
    expect(getNavigationActionForMouseButton(4)).toBe("forward");
    // left, middle and right clicks stay the editor's
    expect(getNavigationActionForMouseButton(0)).toBeNull();
    expect(getNavigationActionForMouseButton(1)).toBeNull();
    expect(getNavigationActionForMouseButton(2)).toBeNull();
    expect(
      getNavigationActionForKey(keydown("ArrowLeft", { metaKey: true })),
    ).toBeNull();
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

  it("can be changed to keys, and saved", () => {
    setNavigationShortcut("back", shortcut("ArrowLeft", { meta: true }));
    expect(
      getNavigationActionForKey(keydown("ArrowLeft", { metaKey: true })),
    ).toBe("back");
    // the side button doesn't go back anymore
    expect(getNavigationActionForMouseButton(3)).toBeNull();
    expect(getNavigationActionForMouseButton(4)).toBe("forward");

    resetNavigationShortcutCache();
    expect(getNavigationShortcut("back")).toEqual(
      shortcut("ArrowLeft", { meta: true }),
    );

    // the default isn't stored
    setNavigationShortcut("back", { mouseButton: 3 });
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

  it("ignores broken or unusable stored values", () => {
    localStorage.setItem(NAVIGATION_SHORTCUT_STORAGE_KEYS.back, "{broken");
    localStorage.setItem(
      NAVIGATION_SHORTCUT_STORAGE_KEYS.forward,
      JSON.stringify({ mouseButton: 0 }),
    );
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });
    expect(getNavigationShortcut("forward")).toEqual({ mouseButton: 4 });

    // a key without modifier would get in the way of typing
    localStorage.setItem(
      NAVIGATION_SHORTCUT_STORAGE_KEYS.back,
      JSON.stringify(shortcut("KeyB")),
    );
    resetNavigationShortcutCache();
    expect(getNavigationShortcut("back")).toEqual({ mouseButton: 3 });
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
    expect(findShortcutConflict({ mouseButton: 4 }, "back")).toBe("forward");
    expect(findShortcutConflict({ mouseButton: 3 }, "back")).toBeNull();
    setNavigationShortcut("back", shortcut("ArrowLeft", { meta: true }));
    expect(
      findShortcutConflict(shortcut("ArrowLeft", { meta: true }), "search"),
    ).toBe("back");
  });
});
