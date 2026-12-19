import { randomUUID } from "node:crypto";

import { InvalidInputError, NotFoundError } from "../domain/errors.mts";
import {
  assertEditableFolder,
  assertFolderAcceptsFolders,
  assertFolderCanMoveInto,
  parseFolderName,
  TEMPLATES_FOLDER_KIND,
  TEMPLATES_FOLDER_NAME,
} from "../domain/folders.mts";

import type { FoldersRepository, RunInTransaction } from "./ports.mts";

export const createFoldersService = ({
  folders,
  transaction,
}: {
  folders: FoldersRepository;
  transaction: RunInTransaction;
}) => {
  const find = (id: string) => {
    const folder = folders.find(id);
    if (!folder) {
      throw new NotFoundError("folder not found");
    }
    return folder;
  };

  /**
   * validates a client-supplied parent folder id (`null`: the root): an
   * existing folder that can hold other folders
   */
  const parseParentId = (parentId: unknown) => {
    if (parentId === null || parentId === undefined || parentId === "") {
      return null;
    }
    const parent = typeof parentId === "string" ? folders.find(parentId) : null;
    if (!parent) {
      throw new InvalidInputError("parent folder not found");
    }
    assertFolderAcceptsFolders(parent);
    return parent.id;
  };

  /** `kind` marks app-managed folders, which stay at the root */
  const create = (
    name: string,
    kind: string | null = null,
    parentId: string | null = null,
  ) => {
    const id = randomUUID();
    folders.insert({ id, name, kind, parentId, now: Date.now() });
    return find(id);
  };

  /** the app-managed folder of `kind`, created (as `name`) if needed */
  const getOrCreateByKind = (kind: string, name: string) =>
    find(folders.findIdByKind(kind) ?? create(name, kind).id);

  return {
    list: () => folders.list(),
    find,
    create,
    getOrCreateByKind,
    /** "Modelos": the notes new ones can start from */
    getOrCreateTemplates: () =>
      getOrCreateByKind(TEMPLATES_FOLDER_KIND, TEMPLATES_FOLDER_NAME),
    createFromInput: (name: unknown, parentId?: unknown) =>
      create(parseFolderName(name), null, parseParentId(parentId)),
    /** throws unless the folder can be renamed, moved or deleted */
    assertEditable: (id: string) => assertEditableFolder(find(id)),
    /** renames and/or moves it (`parentId`: `null` moves it to the root) */
    update: (id: string, input: { name?: unknown; parentId?: unknown }) => {
      const folder = find(id);
      assertEditableFolder(folder);
      // a name is required unless the folder only moves
      const name =
        input.name === undefined && input.parentId !== undefined
          ? undefined
          : parseFolderName(input.name);
      const parentId =
        input.parentId === undefined
          ? undefined
          : parseParentId(input.parentId);
      if (parentId !== undefined) {
        assertFolderCanMoveInto(
          folder,
          parentId,
          (id) => folders.find(id)?.parentId ?? null,
        );
      }
      transaction(() => {
        if (name !== undefined) {
          folders.rename(id, name);
        }
        if (parentId !== undefined) {
          folders.move(id, parentId);
        }
      });
      return find(id);
    },
    /** what was inside (notes and folders) moves up into its parent */
    delete: (id: string) => {
      assertEditableFolder(find(id));
      transaction(() => folders.delete(id));
    },
  };
};

export type FoldersService = ReturnType<typeof createFoldersService>;
