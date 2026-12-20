/**
 * What the application layer needs from storage. Implemented by
 * `infrastructure/sqlite`.
 */

import type { NoteWithMentionSources } from "../domain/backlinks.mts";
import type { ColorDefaults } from "../domain/colorDefaults.mts";
import type { Folder } from "../domain/folders.mts";
import type { Library } from "../domain/library.mts";
import type {
  Note,
  NoteFile,
  NoteSummary,
  TrashedNote,
} from "../domain/notes.mts";
import type { SearchableNote } from "../domain/search.mts";

export interface NotesRepository {
  /** most recently updated first */
  list(): NoteSummary[];
  find(id: string): NoteSummary | null;
  findWithScene(id: string): Note | null;
  findIdByDailyDate(date: string): string | null;
  insert(note: {
    id: string;
    title: string;
    folderId: string | null;
    dailyDate: string | null;
    now: number;
  }): void;
  /** a new note with the source's scene, images and thumbnail */
  insertCopy(
    sourceId: string,
    copy: { id: string; title: string; folderId: string | null; now: number },
  ): void;
  /** replaces the given fields, bumping `updatedAt` */
  update(
    id: string,
    fields: {
      title?: string;
      elements?: unknown[];
      appState?: Record<string, unknown>;
      thumbnail?: Uint8Array | null;
    },
    now: number,
  ): void;
  /** doesn't bump `updatedAt` */
  move(id: string, folderId: string | null): void;
  /** doesn't bump `updatedAt` */
  setFavorite(id: string, isFavorite: boolean): void;
  /** files the note already has are kept as they are */
  addFiles(id: string, files: NoteFile[]): void;
  removeFilesExcept(id: string, keptFileIds: Set<unknown>): void;
  /** deletes the note for good (in the trash or not) */
  delete(id: string): void;
  /**
   * moves the note to the trash: it's left out of everything else (`find`
   * and the lists), and a daily note frees its day
   */
  trash(id: string, now: number): void;
  /** the notes in the trash, most recently deleted first */
  listTrashed(): TrashedNote[];
  /** `null` if the note doesn't exist or isn't in the trash */
  findTrashed(id: string): TrashedNote | null;
  /** takes the note out of the trash, into `folderId` */
  restore(
    id: string,
    to: { folderId: string | null; dailyDate: string | null },
  ): void;
  /** deletes for good the notes that went to the trash before `time` */
  deleteTrashedBefore(time: number): void;
  /** empties the trash */
  deleteAllTrashed(): void;
  /** doesn't bump `updatedAt` (the scene didn't change) */
  saveThumbnail(id: string, thumbnail: Uint8Array | null): void;
  /** every note, with the text written in its drawing */
  listSearchable(): SearchableNote[];
  /** every note, with the texts of its drawing that may mention others */
  listMentionSources(): NoteWithMentionSources[];
  /** `null` if the note or its thumbnail doesn't exist */
  findThumbnail(id: string): Uint8Array | null;
}

export interface FoldersRepository {
  /** app-managed folders first, then by name (case-insensitive) */
  list(): Folder[];
  find(id: string): Folder | null;
  findIdByKind(kind: string): string | null;
  insert(folder: {
    id: string;
    name: string;
    kind: string | null;
    parentId: string | null;
    now: number;
  }): void;
  rename(id: string, name: string): void;
  /** moves the folder into `parentId` (`null`: the root) */
  move(id: string, parentId: string | null): void;
  /** its notes and folders move up into its parent, then it's deleted */
  delete(id: string): void;
}

export interface LibraryRepository {
  find(): Library | null;
  save(library: Library, now: number): void;
}

export interface ColorDefaultsRepository {
  list(): ColorDefaults;
  /** replaces the slot's defaults */
  replace(slot: string, defaults: (string | null)[]): void;
}

/** runs `fn` atomically: all of its writes, or none if it throws */
export type RunInTransaction = (fn: () => void) => void;

/** how much a notes database holds */
export type DatabaseSummary = { noteCount: number; folderCount: number };

/** the database as a whole file, for backups and moving to another computer */
export interface DatabaseFiles {
  summary(): DatabaseSummary;
  /** writes a consistent copy of the database to `file` (must not exist) */
  snapshot(file: string): void;
  /**
   * checks `file` is a notes database (of this version or an older one) and
   * migrates it in place to the current schema. Throws `InvalidInputError`
   * if it isn't one
   */
  prepareImport(file: string): DatabaseSummary;
  /** replaces all the data (notes, folders, library…) by that of `file`,
   * prepared by `prepareImport`, atomically */
  replaceWith(file: string): void;
}
