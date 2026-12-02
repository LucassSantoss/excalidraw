import {
  checkShortcut,
  formatShortcut,
  getDefaultSearchShortcut,
  getSearchShortcut,
  isSearchShortcutEvent,
  resetSearchShortcutCache,
  SEARCH_SHORTCUT_STORAGE_KEY,
  setSearchShortcut,
  shortcutFromEvent,
} from "../notes/searchShortcut";

import type { Shortcut } from "../notes/searchShortcut";

/** the quick search's shortcut: recording, checking, saving and matching it */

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
});

describe("formatShortcut", () => {
  it("uses macOS symbols, in macOS order", () => {
    expect(formatShortcut(shortcut("KeyO", { meta: true }), true)).toBe("⌘O");
    expect(
      formatShortcut(
        shortcut("KeyF", { meta: true, shift: true, alt: true, ctrl: true }),
        true,
      ),
    ).toBe("⌃⌥⇧⌘F");
  });

  it("spells the modifiers out elsewhere", () => {
    expect(formatShortcut(shortcut("KeyO", { ctrl: true }), false)).toBe(
      "Ctrl+O",
    );
    expect(
      formatShortcut(shortcut("Digit1", { ctrl: true, shift: true }), false),
    ).toBe("Ctrl+Shift+1");
    expect(formatShortcut(shortcut("Slash", { alt: true }), false)).toBe(
      "Alt+/",
    );
    expect(formatShortcut(shortcut("F5"), false)).toBe("F5");
  });

  it("shows the modifiers alone while they're held", () => {
    expect(
      formatShortcut({ ...shortcut("", { meta: true }), code: null }, true),
    ).toBe("⌘");
  });
});

describe("shortcutFromEvent", () => {
  it("records the physical key, whatever Shift or Option type", () => {
    // Option+P types "π" on macOS
    expect(
      shortcutFromEvent(
        keydown("KeyP", { key: "π", metaKey: true, altKey: true }),
      ),
    ).toEqual(shortcut("KeyP", { meta: true, alt: true }));
  });

  it("has no key while only modifiers are held", () => {
    expect(
      shortcutFromEvent(keydown("MetaLeft", { key: "Meta", metaKey: true })),
    ).toEqual({ ...shortcut("", { meta: true }), code: null });
  });

  it("refuses keys that can't be a shortcut", () => {
    expect(shortcutFromEvent(keydown("Enter", { ctrlKey: true }))).toBeNull();
    expect(shortcutFromEvent(keydown("ArrowUp", { ctrlKey: true }))).toBeNull();
    expect(shortcutFromEvent(keydown("Space", { metaKey: true }))).toBeNull();
  });
});

describe("checkShortcut", () => {
  it("accepts a free shortcut", () => {
    expect(checkShortcut(shortcut("KeyP", { meta: true }), true)).toEqual({
      valid: true,
    });
    expect(checkShortcut(shortcut("F2"), true)).toEqual({ valid: true });
  });

  it("refuses a key without Cmd, Ctrl or Option, which would be typed", () => {
    expect(checkShortcut(shortcut("KeyP"), true).valid).toBe(false);
    expect(checkShortcut(shortcut("KeyP", { shift: true }), true).valid).toBe(
      false,
    );
  });

  it("refuses what the system or the app already does", () => {
    for (const reserved of [
      shortcut("KeyQ", { meta: true }),
      shortcut("KeyW", { meta: true }),
      shortcut("KeyC", { meta: true }),
      shortcut("KeyV", { meta: true }),
      shortcut("KeyZ", { meta: true, shift: true }),
      shortcut("KeyH", { meta: true }),
      shortcut("KeyR", { meta: true }),
      shortcut("Digit4", { meta: true, shift: true }),
    ]) {
      expect(checkShortcut(reserved, true).valid).toBe(false);
    }
    expect(checkShortcut(shortcut("KeyQ", { meta: true }), true)).toEqual({
      valid: false,
      error: "⌘Q já é usado para sair do app. Escolha outro atalho.",
    });
    expect(checkShortcut(shortcut("KeyW", { ctrl: true }), false).valid).toBe(
      false,
    );
    // only on macOS
    expect(checkShortcut(shortcut("KeyH", { ctrl: true }), false).valid).toBe(
      true,
    );
  });

  it("warns about an editor shortcut it takes over", () => {
    expect(checkShortcut(shortcut("KeyF", { meta: true }), true)).toEqual({
      valid: true,
      warning:
        "No editor, ⌘F era buscar no desenho: agora ele abre a busca de notas.",
    });
    expect(
      checkShortcut(shortcut("KeyP", { ctrl: true, shift: true }), false),
    ).toMatchObject({ valid: true, warning: expect.any(String) });
  });
});

describe("the saved shortcut", () => {
  it("is Cmd+O / Ctrl+O by default", () => {
    expect(getDefaultSearchShortcut(true)).toEqual(
      shortcut("KeyO", { meta: true }),
    );
    expect(getDefaultSearchShortcut(false)).toEqual(
      shortcut("KeyO", { ctrl: true }),
    );
    // jsdom isn't macOS
    expect(isSearchShortcutEvent(keydown("KeyO", { ctrlKey: true }))).toBe(
      true,
    );
  });

  it("replaces the default once saved, and survives a restart", () => {
    setSearchShortcut(shortcut("KeyP", { ctrl: true }));

    expect(isSearchShortcutEvent(keydown("KeyP", { ctrlKey: true }))).toBe(
      true,
    );
    expect(isSearchShortcutEvent(keydown("KeyO", { ctrlKey: true }))).toBe(
      false,
    );
    // with another modifier, it's another shortcut
    expect(
      isSearchShortcutEvent(keydown("KeyP", { ctrlKey: true, shiftKey: true })),
    ).toBe(false);

    resetSearchShortcutCache();
    expect(getSearchShortcut()).toEqual(shortcut("KeyP", { ctrl: true }));
  });

  it("goes back to the default", () => {
    setSearchShortcut(shortcut("KeyP", { ctrl: true }));
    setSearchShortcut(null);

    expect(localStorage.getItem(SEARCH_SHORTCUT_STORAGE_KEY)).toBeNull();
    expect(getSearchShortcut()).toEqual(getDefaultSearchShortcut());
  });

  it("ignores a broken or no longer allowed stored value", () => {
    localStorage.setItem(SEARCH_SHORTCUT_STORAGE_KEY, "{not json");
    expect(getSearchShortcut()).toEqual(getDefaultSearchShortcut());

    resetSearchShortcutCache();
    localStorage.setItem(
      SEARCH_SHORTCUT_STORAGE_KEY,
      JSON.stringify(shortcut("KeyC", { ctrl: true })),
    );
    expect(getSearchShortcut()).toEqual(getDefaultSearchShortcut());

    resetSearchShortcutCache();
    localStorage.setItem(
      SEARCH_SHORTCUT_STORAGE_KEY,
      JSON.stringify({ code: "KeyP", ctrl: "yes" }),
    );
    expect(getSearchShortcut()).toEqual(getDefaultSearchShortcut());
  });
});
