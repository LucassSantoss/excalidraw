import { ForbiddenError, InvalidInputError } from "./errors.mts";

/**
 * Folders, which can hold other folders (`parentId`, `null`: at the root).
 * App-managed folders have a `kind` (the daily notes one, the templates one):
 * they stay at the root, hold no folders and can't be renamed, moved or
 * deleted.
 */
export type Folder = {
  id: string;
  name: string;
  kind: string | null;
  /** the folder holding this one (`null`: at the root) */
  parentId: string | null;
  createdAt: number;
  /** notes directly inside (not in its subfolders) */
  noteCount: number;
};

export const DAILY_FOLDER_KIND = "daily";
export const DAILY_FOLDER_NAME = "Notas Diárias";
/** the notes new ones can start from ("Nova nota" ▾, "Salvar como modelo") */
export const TEMPLATES_FOLDER_KIND = "templates";
export const TEMPLATES_FOLDER_NAME = "Modelos";

export const parseFolderName = (name: unknown) => {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) {
    throw new InvalidInputError("folder name is required");
  }
  return trimmed;
};

export const assertEditableFolder = (folder: Folder) => {
  if (folder.kind) {
    throw new ForbiddenError("this folder can't be renamed or deleted");
  }
};

/** throws unless `folder` can hold other folders */
export const assertFolderAcceptsFolders = (folder: Folder) => {
  if (folder.kind) {
    throw new ForbiddenError("this folder can't hold other folders");
  }
};

/**
 * Throws unless `folder` can move into `parentId` (`null`: the root): not
 * into itself or a folder inside it, which would make a loop.
 * `getParentId` walks up the tree.
 */
export const assertFolderCanMoveInto = (
  folder: Folder,
  parentId: string | null,
  getParentId: (id: string) => string | null,
) => {
  for (let id = parentId; id; id = getParentId(id)) {
    if (id === folder.id) {
      throw new InvalidInputError("a folder can't go inside itself");
    }
  }
};

/** the daily notes folder only holds daily notes, which can't be templates */
export const assertFolderAcceptsNote = (
  folder: Folder,
  isDailyNote: boolean,
) => {
  if (folder.kind === DAILY_FOLDER_KIND && !isDailyNote) {
    throw new ForbiddenError("only daily notes can be in this folder");
  }
  if (folder.kind === TEMPLATES_FOLDER_KIND && isDailyNote) {
    throw new ForbiddenError("daily notes can't be templates");
  }
};

/** the ids of `folderId` and of every folder inside it, however deep */
export const getFolderWithSubfolders = (
  folders: readonly Pick<Folder, "id" | "parentId">[],
  folderId: string,
) => {
  const ids = new Set([folderId]);
  // a folder's parent may come after it: repeats until nothing is added
  for (let added = true; added; ) {
    added = false;
    for (const folder of folders) {
      if (folder.parentId && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        added = true;
      }
    }
  }
  return ids;
};
