import {
  canGoBack,
  canGoForward,
  goInNoteHistory,
  initNoteHistory,
  NOTE_HISTORY_LAST_INDEX_KEY,
  onNoteHistoryPopState,
  pushNoteHistory,
} from "../notes/noteHistory";

/** where the window is in the notes it opened, to go back and forward */

/** goes back or forward like the browser, waiting for its `popstate` */
const traverse = (delta: number) =>
  new Promise<-1 | 0 | 1>((resolve) => {
    window.addEventListener(
      "popstate",
      () => resolve(onNoteHistoryPopState()),
      { once: true },
    );
    window.history.go(delta);
  });

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  initNoteHistory();
});

describe("note history", () => {
  it("has nowhere to go at first", () => {
    expect(canGoBack()).toBe(false);
    expect(canGoForward()).toBe(false);
  });

  it("goes back and forward between the opened places", async () => {
    pushNoteHistory("/?note=a");
    pushNoteHistory("/?note=b");
    expect(canGoBack()).toBe(true);
    expect(canGoForward()).toBe(false);

    expect(await traverse(-1)).toBe(-1);
    expect(window.location.search).toBe("?note=a");
    expect(canGoBack()).toBe(true);
    expect(canGoForward()).toBe(true);

    expect(await traverse(-1)).toBe(-1);
    expect(window.location.search).toBe("");
    expect(canGoBack()).toBe(false);
    expect(canGoForward()).toBe(true);

    expect(await traverse(1)).toBe(1);
    expect(window.location.search).toBe("?note=a");
  });

  it("drops the places ahead when opening another one", async () => {
    pushNoteHistory("/?note=a");
    pushNoteHistory("/?note=b");
    await traverse(-1);
    expect(canGoForward()).toBe(true);
    pushNoteHistory("/?note=c");
    expect(canGoForward()).toBe(false);
    expect(canGoBack()).toBe(true);
  });

  it("keeps its place when the window is reloaded", async () => {
    pushNoteHistory("/?note=a");
    pushNoteHistory("/?note=b");
    await traverse(-1);
    expect(sessionStorage.getItem(NOTE_HISTORY_LAST_INDEX_KEY)).toBe("2");
    // reloading keeps the entries and their state
    initNoteHistory();
    expect(canGoBack()).toBe(true);
    expect(canGoForward()).toBe(true);
  });

  it("saves the note before leaving, and only goes where it can", async () => {
    const go = vi.spyOn(window.history, "go");
    const beforeLeave = vi.fn();
    expect(await goInNoteHistory(-1, beforeLeave)).toBe(false);
    expect(beforeLeave).not.toHaveBeenCalled();
    expect(go).not.toHaveBeenCalled();

    pushNoteHistory("/?note=a");
    const popstate = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    expect(await goInNoteHistory(-1, beforeLeave)).toBe(true);
    expect(beforeLeave).toHaveBeenCalledTimes(1);
    expect(go).toHaveBeenCalledWith(-1);
    // pressing again before the window got there doesn't skip a note
    expect(await goInNoteHistory(-1, beforeLeave)).toBe(false);
    await popstate;
    onNoteHistoryPopState();
    expect(canGoForward()).toBe(true);
    go.mockRestore();
  });
});
