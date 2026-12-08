import {
  describeBacklinkTime,
  getFirstUnopenedIndex,
  groupBacklinks,
  markBacklinkOpened,
  resetOpenedBacklinks,
  setOpenedFromBacklinks,
  takeOpenedFromBacklinks,
  wasBacklinkOpened,
} from "../notes/backlinks";
import {
  getBacklinksShortcut,
  getDefaultBacklinksShortcut,
  isBacklinksShortcutEvent,
  resetBacklinksShortcutCache,
  setBacklinksShortcut,
} from "../notes/backlinksShortcut";
import {
  findShortcutConflict,
  resetNavigationShortcutCache,
  setNavigationShortcut,
} from "../notes/navigationShortcuts";
import {
  checkShortcut,
  resetSearchShortcutCache,
} from "../notes/searchShortcut";

import type { Backlink } from "../notes/notesApi";

/** the notes that mention the open note: the list next to its title */

const shortcut = (
  code: string,
  modifiers: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean },
) => ({
  code,
  meta: false,
  ctrl: false,
  alt: false,
  shift: false,
  ...modifiers,
});

beforeEach(() => {
  localStorage.clear();
  resetOpenedBacklinks();
  resetBacklinksShortcutCache();
  resetSearchShortcutCache();
  resetNavigationShortcutCache();
});

describe("describeBacklinkTime", () => {
  const now = new Date(2026, 11, 8, 15, 0);

  it("tells the day of daily notes", () => {
    const day = (dailyDate: string) =>
      describeBacklinkTime({ dailyDate, updatedAt: 0 }, now);
    expect(day("2026-12-08")).toBe("hoje");
    expect(day("2026-12-09")).toBe("amanhã");
    expect(day("2026-12-07")).toBe("ontem");
    expect(day("2026-12-04")).toBe("há 4 dias");
    expect(day("2026-11-20")).toMatch(/^20 de nov/);
  });

  it("tells when the other notes were edited", () => {
    const edited = (date: Date) =>
      describeBacklinkTime({ dailyDate: null, updatedAt: date.getTime() }, now);
    expect(edited(new Date(2026, 11, 8, 14, 59, 30))).toBe("agora");
    expect(edited(new Date(2026, 11, 8, 14, 40))).toBe("há 20 min");
    expect(edited(new Date(2026, 11, 8, 9, 0))).toBe("há 6 h");
    expect(edited(new Date(2026, 11, 7, 23, 0))).toBe("ontem");
    expect(edited(new Date(2026, 11, 5, 10, 0))).toBe("há 3 dias");
    expect(edited(new Date(2026, 9, 1))).toMatch(/^1 de out/);
  });
});

describe("going through the notes of the list", () => {
  const backlink = (id: string, dailyDate: string | null = null) =>
    ({ id, dailyDate } as Backlink);

  it("groups daily notes apart", () => {
    const list = [backlink("a", "2026-12-09"), backlink("b"), backlink("c")];
    expect(groupBacklinks(list)).toEqual({
      daily: [list[0]],
      others: [list[1], list[2]],
    });
  });

  it("starts at the first note not opened from it yet", () => {
    const list = [backlink("a"), backlink("b"), backlink("c")];
    expect(getFirstUnopenedIndex("grafo", list)).toBe(0);
    markBacklinkOpened("grafo", "a");
    expect(wasBacklinkOpened("grafo", "a")).toBe(true);
    expect(getFirstUnopenedIndex("grafo", list)).toBe(1);
    // per note
    expect(getFirstUnopenedIndex("outra", list)).toBe(0);
    markBacklinkOpened("grafo", "b");
    markBacklinkOpened("grafo", "c");
    // all opened: from the start again
    expect(getFirstUnopenedIndex("grafo", list)).toBe(0);
  });

  it("tells the opened note where it was opened from, once", () => {
    setOpenedFromBacklinks("hoje", "Grafo");
    expect(takeOpenedFromBacklinks("outra")).toBeNull();
    setOpenedFromBacklinks("hoje", "Grafo");
    expect(takeOpenedFromBacklinks("hoje")).toBe("Grafo");
    expect(takeOpenedFromBacklinks("hoje")).toBeNull();
  });
});

describe("the shortcut opening the list", () => {
  it("is ⇧⌘B (Ctrl+Shift+B off the Mac), free in the editor", () => {
    expect(getDefaultBacklinksShortcut(true)).toEqual(
      shortcut("KeyB", { meta: true, shift: true }),
    );
    expect(getDefaultBacklinksShortcut(false)).toEqual(
      shortcut("KeyB", { ctrl: true, shift: true }),
    );
    for (const isMac of [true, false]) {
      expect(checkShortcut(getDefaultBacklinksShortcut(isMac), isMac)).toEqual({
        valid: true,
      });
    }
    // the tests don't run on a Mac
    expect(
      isBacklinksShortcutEvent(
        new KeyboardEvent("keydown", {
          code: "KeyB",
          ctrlKey: true,
          shiftKey: true,
        }),
      ),
    ).toBe(true);
  });

  it("can be changed, and isn't taken by the other shortcuts", () => {
    const ctrlJ = shortcut("KeyJ", { ctrl: true });
    setBacklinksShortcut(ctrlJ);
    expect(getBacklinksShortcut()).toEqual(ctrlJ);
    resetBacklinksShortcutCache();
    expect(getBacklinksShortcut()).toEqual(ctrlJ);
    expect(findShortcutConflict(ctrlJ, "search")).toBe("backlinks");
    expect(findShortcutConflict(ctrlJ, "back")).toBe("backlinks");
    expect(findShortcutConflict(ctrlJ, "backlinks")).toBeNull();

    setNavigationShortcut("back", shortcut("KeyK", { ctrl: true }));
    expect(
      findShortcutConflict(shortcut("KeyK", { ctrl: true }), "backlinks"),
    ).toBe("back");

    setBacklinksShortcut(null);
    expect(getBacklinksShortcut()).toEqual(getDefaultBacklinksShortcut());
  });
});
