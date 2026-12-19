import {
  buildMapItems,
  folderItemId,
  getFolderColors,
} from "../notes/notesMapItems";

import type { Folder, NoteGraph } from "../notes/notesApi";

const folder = (id: string, name: string, parentId: string | null = null) =>
  ({
    id,
    name,
    parentId,
    kind: null,
    createdAt: 0,
    noteCount: 0,
  } as Folder);

const note = (id: string, folderId: string | null = null, extra = {}) => ({
  id,
  title: id,
  folderId,
  isDaily: false,
  isFavorite: false,
  createdAt: 0,
  updatedAt: 0,
  hasThumbnail: false,
  needsThumbnail: false,
  thumbnailVersion: 0,
  dailyDate: null,
  ...extra,
});

const link = (source: string, target: string) => ({
  source,
  target,
  mentions: 1,
  ambiguous: false,
});

describe("map of the notes: what it shows", () => {
  const folders = [
    folder("work", "Trabalho"),
    folder("clients", "Clientes", "work"),
    folder("uni", "Faculdade"),
    { ...folder("daily", "Notas Diárias"), kind: "daily" as const },
  ];
  const graph: NoteGraph = {
    notes: [
      note("a", "clients", { isFavorite: true }),
      note("b", "uni"),
      note("c"),
      note("d", "uni"),
      note("e", "daily", { isDaily: true }),
    ],
    links: [link("a", "b"), link("b", "c"), link("e", "a")],
  };

  it("gives each folder at the root a color, kept by the folders inside", () => {
    const colors = getFolderColors(folders);
    // by name: Faculdade, Trabalho
    expect(colors.get("uni")).toBe(0);
    expect(colors.get("work")).toBe(1);
    expect(colors.get("clients")).toBe(1);
    expect(colors.get("daily")).toBe(null);
  });

  it("shows the linked notes, their folders and the folders above", () => {
    const { items, links } = buildMapItems({
      graph,
      folders,
      scope: "all",
      currentNoteId: null,
      showUnlinked: false,
      showFolders: true,
    });
    expect(items.map((item) => item.id).sort()).toEqual(
      [
        "a",
        "b",
        "c",
        "e",
        folderItemId("clients"),
        folderItemId("work"),
        folderItemId("uni"),
        folderItemId("daily"),
      ].sort(),
    );
    const work = items.find((item) => item.id === folderItemId("work"));
    expect(work).toMatchObject({ kind: "folder", noteCount: 1 });
    expect(
      links
        .filter((link) => link.kind === "folder")
        .map((link) => `${link.source}>${link.target}`)
        .sort(),
    ).toEqual(
      [
        `a>${folderItemId("clients")}`,
        `${folderItemId("clients")}>${folderItemId("work")}`,
        `b>${folderItemId("uni")}`,
        `e>${folderItemId("daily")}`,
      ].sort(),
    );
    expect(links.filter((link) => link.kind === "mention").length).toBe(3);
    expect(items.find((item) => item.id === "a")).toMatchObject({
      colorIndex: 1,
      degree: 2,
    });
  });

  it("leaves the folders out when asked, and shows the unlinked notes", () => {
    const { items, links } = buildMapItems({
      graph,
      folders,
      scope: "all",
      currentNoteId: null,
      showUnlinked: true,
      showFolders: false,
    });
    expect(items.map((item) => item.id).sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(links.every((link) => link.kind === "mention")).toBe(true);
  });

  it("around a note: the notes two links away and their folders", () => {
    const { items } = buildMapItems({
      graph,
      folders,
      scope: "around",
      currentNoteId: "c",
      showUnlinked: false,
      showFolders: true,
    });
    expect(items.map((item) => item.id).sort()).toEqual(
      [
        "a",
        "b",
        "c",
        folderItemId("clients"),
        folderItemId("work"),
        folderItemId("uni"),
      ].sort(),
    );
  });
});
