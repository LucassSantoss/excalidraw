/**
 * The folders the quick search shows: found by name (or by the folders
 * above them), and those inside a folder opened in the search.
 */

import {
  FAVORITES_FOLDER_ID,
  FOLDER_PATH_SEPARATOR,
  getFolderAncestry,
} from "./notesApi";

import type { Folder, NoteSummary } from "./notesApi";

/** a folder as listed by the search */
export type SearchFolder = Folder & {
  /** e.g. "Trabalho › Clientes › Acme" */
  path: string;
  /** the folders above it, e.g. "Trabalho › Clientes" (`""`: at the root) */
  parentPath: string;
  /** folders directly inside */
  folderCount: number;
  /** the most recent notes directly inside that have a thumbnail */
  previews: NoteSummary[];
};

const MAX_PREVIEWS = 2;
/** folders listed above the notes when typing */
export const MAX_FOLDER_RESULTS = 4;

/** lowercase, without accents ("Reunião" → "reuniao") */
export const normalizeForSearch = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/**
 * every folder with its path, counts and previews, "Favoritas" (the starred
 * notes, like the gallery) included while it has notes
 */
export const getSearchFolders = (
  folders: readonly Folder[],
  notes: readonly NoteSummary[],
): SearchFolder[] => {
  const byRecency = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  const favorites = byRecency.filter((note) => note.isFavorite);
  const all: Folder[] = [
    ...(favorites.length
      ? [
          {
            id: FAVORITES_FOLDER_ID,
            name: "Favoritas",
            kind: "favorites" as const,
            parentId: null,
            createdAt: 0,
            noteCount: favorites.length,
          },
        ]
      : []),
    ...folders,
  ];
  return all.map((folder) => {
    const ancestry = getFolderAncestry(folders, folder.parentId);
    const parentPath = ancestry
      .map((ancestor) => ancestor.name)
      .join(FOLDER_PATH_SEPARATOR);
    return {
      ...folder,
      path: parentPath
        ? `${parentPath}${FOLDER_PATH_SEPARATOR}${folder.name}`
        : folder.name,
      parentPath,
      folderCount: folders.filter((other) => other.parentId === folder.id)
        .length,
      previews: (folder.kind === "favorites"
        ? favorites
        : byRecency.filter((note) => note.folderId === folder.id)
      )
        .filter((note) => note.hasThumbnail)
        .slice(0, MAX_PREVIEWS),
    };
  });
};

/** whether `folder` is inside `scopeId`, however deep (not `scopeId` itself) */
const isInside = (
  folders: readonly SearchFolder[],
  folder: SearchFolder,
  scopeId: string,
) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set<string>();
  for (
    let parent = folder.parentId ? byId.get(folder.parentId) : undefined;
    parent && !seen.has(parent.id);
    parent = parent.parentId ? byId.get(parent.parentId) : undefined
  ) {
    if (parent.id === scopeId) {
      return true;
    }
    seen.add(parent.id);
  }
  return false;
};

/**
 * The folders matching every word of the query: names starting with it
 * first, then names containing it, then names containing its words, then
 * folders whose path does (a folder in "Trabalho" for "trabalho"). Within a
 * folder opened in the search (`scopeId`), only the folders inside it.
 * An empty query lists the folders directly inside `scopeId` (none at the
 * root: the search starts with the recent notes).
 */
export const findFolders = (
  folders: readonly SearchFolder[],
  query: string,
  scopeId: string | null,
) => {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery) {
    return scopeId
      ? folders.filter((folder) => folder.parentId === scopeId)
      : [];
  }
  const words = normalizedQuery.split(/\s+/);
  return folders
    .filter((folder) => !scopeId || isInside(folders, folder, scopeId))
    .map((folder) => {
      const name = normalizeForSearch(folder.name);
      const path = normalizeForSearch(folder.path);
      const rank = name.startsWith(normalizedQuery)
        ? 0
        : name.includes(normalizedQuery)
        ? 1
        : words.every((word) => name.includes(word))
        ? 2
        : words.every((word) => path.includes(word))
        ? 3
        : -1;
      return { folder, rank };
    })
    .filter(({ rank }) => rank >= 0)
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        // the closest to the root first, then by name
        a.folder.path.split(FOLDER_PATH_SEPARATOR).length -
          b.folder.path.split(FOLDER_PATH_SEPARATOR).length ||
        a.folder.name.localeCompare(b.folder.name),
    )
    .slice(0, MAX_FOLDER_RESULTS)
    .map(({ folder }) => folder);
};

/** "3 notas · 1 pasta", or "Vazia" */
export const describeFolderContent = (folder: SearchFolder) =>
  [
    folder.noteCount &&
      `${folder.noteCount} ${folder.noteCount === 1 ? "nota" : "notas"}`,
    folder.folderCount &&
      `${folder.folderCount} ${folder.folderCount === 1 ? "pasta" : "pastas"}`,
  ]
    .filter(Boolean)
    .join(" · ") || "Vazia";
