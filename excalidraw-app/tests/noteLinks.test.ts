import { getTextLinkRanges } from "@excalidraw/element";
import { newTextElement } from "@excalidraw/element";

import {
  createNoteLinkIndex,
  findNoteMentions,
  getElementNoteMentions,
  getNoteLinkRefs,
  noteLinkStore,
  pruneNoteLinkRefs,
  slugifyNoteTitle,
  suggestNotes,
} from "../notes/noteLinks";

import type { NoteLinkTarget } from "../notes/noteLinks";

/** links between notes: `@Note title` written in a drawing */

const note = (
  id: string,
  title: string,
  updatedAt = 0,
  folderId: string | null = null,
): NoteLinkTarget => ({ id, title, updatedAt, folderId });

const notes = [
  note("weekly", "Reunião semanal", 5),
  note("ideas", "Ideias", 3),
  note("app-ideas", "Ideias de app", 4),
  note("untitled", ""),
];
const index = createNoteLinkIndex(notes);

const linked = (
  text: string,
  refs = [] as { label: string; noteId: string }[],
) =>
  findNoteMentions(text, index, refs).map((mention) => ({
    text: text.slice(mention.start, mention.end),
    ids: mention.notes.map((target) => target.id),
  }));

describe("findNoteMentions", () => {
  it("links @ followed by a note's title, ignoring case", () => {
    expect(linked("ver @reunião SEMANAL amanhã")).toEqual([
      { text: "@reunião SEMANAL", ids: ["weekly"] },
    ]);
  });

  it("links the title written as a slug, accents optional", () => {
    expect(linked("ver @reuniao-semanal.")).toEqual([
      { text: "@reuniao-semanal", ids: ["weekly"] },
    ]);
    expect(linked("@Ideias-de-app, depois")).toEqual([
      { text: "@Ideias-de-app", ids: ["app-ideas"] },
    ]);
  });

  it("prefers the longest title", () => {
    expect(linked("@Ideias de app e @Ideias")).toEqual([
      { text: "@Ideias de app", ids: ["app-ideas"] },
      { text: "@Ideias", ids: ["ideas"] },
    ]);
  });

  it("only links whole words", () => {
    expect(linked("@Ideiasx @Ideias!")).toEqual([
      { text: "@Ideias", ids: ["ideas"] },
    ]);
  });

  it("ignores e-mail addresses and unknown names", () => {
    expect(linked("lucas@Ideias.com @desconhecida @")).toEqual([]);
  });

  it("links a title wrapped onto two lines", () => {
    expect(linked("@Reunião\nsemanal")).toEqual([
      { text: "@Reunião\nsemanal", ids: ["weekly"] },
    ]);
  });

  it("points to every note with the title, most recent first", () => {
    const duplicated = createNoteLinkIndex([
      note("old", "Plano", 1),
      note("new", "plano", 9),
    ]);
    expect(
      findNoteMentions("@Plano", duplicated)[0].notes.map(({ id }) => id),
    ).toEqual(["new", "old"]);
  });

  it("follows a picked link to its note: renamed, or among same titles", () => {
    // "Ideias" was picked, then renamed "Brainstorm"
    const renamed = createNoteLinkIndex([note("ideas", "Brainstorm")]);
    expect(
      findNoteMentions("@Ideias", renamed, [
        { label: "Ideias", noteId: "ideas" },
      ]).map((mention) => mention.notes[0].id),
    ).toEqual(["ideas"]);

    const duplicated = createNoteLinkIndex([
      note("a", "Plano", 9),
      note("b", "Plano", 1),
    ]);
    expect(
      findNoteMentions("@Plano", duplicated, [
        { label: "Plano", noteId: "b" },
      ])[0].notes,
    ).toEqual([note("b", "Plano", 1)]);
  });

  it("stops linking a deleted note", () => {
    expect(linked("@Antiga", [{ label: "Antiga", noteId: "deleted" }])).toEqual(
      [],
    );
  });
});

describe("slugifyNoteTitle", () => {
  it("drops case, accents and punctuation", () => {
    expect(slugifyNoteTitle("  Reunião: Q3 / 2026! ")).toBe("reuniao-q3-2026");
  });
});

describe("suggestNotes", () => {
  it("lists titles starting with the query first, then containing it", () => {
    expect(suggestNotes("ide", notes).map(({ id }) => id)).toEqual([
      "app-ideas",
      "ideas",
    ]);
    expect(suggestNotes("app", notes).map(({ id }) => id)).toEqual([
      "app-ideas",
    ]);
  });

  it("lists recent notes for a bare @, without the current one or untitled", () => {
    expect(
      suggestNotes("", notes, { excludeId: "weekly" }).map(({ id }) => id),
    ).toEqual(["app-ideas", "ideas"]);
  });
});

describe("getNoteLinkRefs / pruneNoteLinkRefs", () => {
  it("reads valid refs only", () => {
    expect(
      getNoteLinkRefs({
        customData: {
          noteLinks: [
            { label: "Ideias", noteId: "ideas" },
            { label: "", noteId: "x" },
            { label: "x" },
            null,
          ],
        },
      }),
    ).toEqual([{ label: "Ideias", noteId: "ideas" }]);
    expect(getNoteLinkRefs({ customData: undefined })).toEqual([]);
  });

  it("keeps refs still written, once", () => {
    expect(
      pruneNoteLinkRefs("veja @ideias", [
        { label: "Ideias", noteId: "ideas" },
        { label: "Ideias", noteId: "ideas" },
        { label: "Plano", noteId: "plan" },
      ]),
    ).toEqual([{ label: "Ideias", noteId: "ideas" }]);
  });
});

describe("noteLinkStore", () => {
  it("makes the editor draw the links of text elements", () => {
    const listener = vi.fn();
    const unsubscribe = noteLinkStore.subscribe(listener);
    expect(noteLinkStore.setNotes(notes)).toBe(true);
    // same notes: nothing to redraw
    expect(noteLinkStore.setNotes([...notes])).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();

    const element = newTextElement({ x: 0, y: 0, text: "olhe @Ideias aqui" });
    expect(getTextLinkRanges(element)).toEqual([{ start: 5, end: 12 }]);
    expect(getElementNoteMentions(element)).toBe(
      getElementNoteMentions(element),
    );

    // renamed elsewhere: no longer a link
    noteLinkStore.setNotes([note("ideas", "Outro nome")]);
    expect(getTextLinkRanges(element)).toEqual([]);
  });
});
