import {
  describeFolderContent,
  findFolders,
  getSearchFolders,
  MAX_FOLDER_RESULTS,
} from "../notes/folderSearch";

import type { Folder, NoteSummary } from "../notes/notesApi";

const folder = (
  id: string,
  name: string,
  parentId: string | null = null,
  extra: Partial<Folder> = {},
): Folder => ({
  id,
  name,
  parentId,
  kind: null,
  createdAt: 0,
  noteCount: 0,
  ...extra,
});

const note = (
  id: string,
  folderId: string | null,
  updatedAt: number,
  extra: Partial<NoteSummary> = {},
): NoteSummary => ({
  id,
  title: id,
  folderId,
  isDaily: false,
  isFavorite: false,
  createdAt: 0,
  updatedAt,
  hasThumbnail: true,
  needsThumbnail: false,
  thumbnailVersion: 1,
  ...extra,
});

const FOLDERS = [
  folder("daily", "Notas Diárias", null, { kind: "daily", noteCount: 1 }),
  folder("work", "Trabalho", null, { noteCount: 2 }),
  folder("clients", "Clientes", "work", { noteCount: 1 }),
  folder("acme", "Acme", "clients"),
  folder("tests", "Testes de carga", "work"),
  folder("home", "Casa"),
  folder("reunioes", "Reuniões", "home"),
];

const NOTES = [
  note("a", "work", 1),
  note("b", "work", 3),
  note("c", "work", 2, { hasThumbnail: false }),
  note("d", "clients", 4, { isFavorite: true }),
  note("e", null, 5),
];

const names = (folders: { name: string }[]) =>
  folders.map((folder) => folder.name);

describe("folders in the quick search", () => {
  const folders = getSearchFolders(FOLDERS, NOTES);
  const byId = (id: string) => folders.find((folder) => folder.id === id)!;

  it("gives each folder its path, counts and most recent previews", () => {
    expect(byId("acme")).toMatchObject({
      path: "Trabalho › Clientes › Acme",
      parentPath: "Trabalho › Clientes",
      folderCount: 0,
    });
    expect(byId("work")).toMatchObject({ parentPath: "", folderCount: 2 });
    // at most 2, with a thumbnail, most recent first
    expect(byId("work").previews.map((note) => note.id)).toEqual(["b", "a"]);
  });

  it('lists "Favoritas" only while it has notes', () => {
    expect(byId("favoritas")).toMatchObject({
      name: "Favoritas",
      kind: "favorites",
      noteCount: 1,
    });
    expect(byId("favoritas").previews.map((note) => note.id)).toEqual(["d"]);
    expect(
      getSearchFolders(FOLDERS, [note("x", null, 1)]).some(
        (folder) => folder.kind === "favorites",
      ),
    ).toBe(false);
  });

  it("finds folders by name, regardless of case and accents", () => {
    expect(names(findFolders(folders, "REUNIOES", null))).toEqual(["Reuniões"]);
    expect(names(findFolders(folders, "diarias", null))).toEqual([
      "Notas Diárias",
    ]);
    expect(findFolders(folders, "nada disso", null)).toEqual([]);
  });

  it("ranks names starting with the query first, then by depth", () => {
    // "Testes" starts with it; "Clientes" contains it; "Acme" is inside
    // "Clientes" (found by its path)
    expect(names(findFolders(folders, "tes", null))).toEqual([
      "Testes de carga",
      "Clientes",
      "Acme",
    ]);
    // a folder inside "Trabalho" is found by its path, after "Trabalho"
    expect(names(findFolders(folders, "trabalho", null))).toEqual([
      "Trabalho",
      "Clientes",
      "Testes de carga",
      "Acme",
    ]);
  });

  it(`shows at most ${MAX_FOLDER_RESULTS} folders`, () => {
    const many = getSearchFolders(
      Array.from({ length: 10 }, (_, index) =>
        folder(`${index}`, `Pasta ${index}`),
      ),
      [],
    );
    expect(findFolders(many, "pasta", null)).toHaveLength(MAX_FOLDER_RESULTS);
  });

  it("within a folder: only the folders inside it, however deep", () => {
    expect(names(findFolders(folders, "", "work"))).toEqual([
      "Clientes",
      "Testes de carga",
    ]);
    expect(names(findFolders(folders, "acme", "work"))).toEqual(["Acme"]);
    expect(findFolders(folders, "casa", "work")).toEqual([]);
    expect(
      findFolders(folders, "trabalho", "work").map((f) => f.id),
    ).not.toContain("work");
    // nothing typed at the root: the search starts with the recent notes
    expect(findFolders(folders, "", null)).toEqual([]);
  });

  it("describes what a folder holds", () => {
    expect(describeFolderContent(byId("work"))).toBe("2 notas · 2 pastas");
    expect(describeFolderContent(byId("clients"))).toBe("1 nota · 1 pasta");
    expect(describeFolderContent(byId("acme"))).toBe("Vazia");
  });
});
