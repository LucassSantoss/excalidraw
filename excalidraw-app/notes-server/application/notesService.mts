import { randomUUID } from "node:crypto";

import { findBacklinks } from "../domain/backlinks.mts";
import { buildNoteGraph } from "../domain/noteGraph.mts";
import { InvalidInputError, NotFoundError } from "../domain/errors.mts";
import {
  assertFolderAcceptsNote,
  DAILY_FOLDER_KIND,
  DAILY_FOLDER_NAME,
  getFolderWithSubfolders,
} from "../domain/folders.mts";
import {
  assertUpToDate,
  getCopyTitle,
  getDailyNoteTitle,
  getReferencedFileIds,
  parseDailyDate,
  parseIsFavorite,
  parseNoteIds,
  parseThumbnail,
  TRASH_RETENTION_MS,
} from "../domain/notes.mts";
import { searchNotes } from "../domain/search.mts";

import type { FoldersService } from "./foldersService.mts";
import type {
  FoldersRepository,
  NotesRepository,
  RunInTransaction,
} from "./ports.mts";
import type { NoteUpdate } from "../domain/notes.mts";

const SEARCH_RESULTS_LIMIT = 30;
/** the most a search can ask for (the gallery's search shows every match) */
const MAX_SEARCH_RESULTS_LIMIT = 1000;

const parseSearchLimit = (limit: unknown) => {
  const value = typeof limit === "string" ? Number(limit) : limit;
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? Math.min(value, MAX_SEARCH_RESULTS_LIMIT)
    : SEARCH_RESULTS_LIMIT;
};
/** searching in "Favoritas": the starred notes of every folder */
const FAVORITES_SCOPE = "favoritas";

export const createNotesService = ({
  notes,
  folders,
  foldersService,
  transaction,
}: {
  notes: NotesRepository;
  folders: FoldersRepository;
  foldersService: FoldersService;
  transaction: RunInTransaction;
}) => {
  const find = (id: string) => {
    const note = notes.find(id);
    if (!note) {
      throw new NotFoundError("note not found");
    }
    return note;
  };

  /**
   * validates a client-supplied folder id (`null`: no folder) for a note,
   * daily or not: the daily notes folder only accepts daily notes
   */
  const parseFolderId = (folderId: unknown, isDailyNote: boolean) => {
    if (folderId === null || folderId === undefined || folderId === "") {
      return null;
    }
    const folder = typeof folderId === "string" ? folders.find(folderId) : null;
    if (!folder) {
      throw new InvalidInputError("folder not found");
    }
    assertFolderAcceptsNote(folder, isDailyNote);
    return folder.id;
  };

  const create = (title: unknown, folderId: unknown) => {
    const id = randomUUID();
    notes.insert({
      id,
      title: String(title ?? ""),
      folderId: parseFolderId(folderId, false),
      dailyDate: null,
      now: Date.now(),
    });
    return find(id);
  };

  /** the note of the given day, or `null` if it wasn't created yet */
  const findDaily = (dateInput: unknown) => {
    const noteId = notes.findIdByDailyDate(parseDailyDate(dateInput));
    return noteId ? find(noteId) : null;
  };

  /** the note of the given day, created in the daily notes folder if needed */
  const getOrCreateDaily = (dateInput: unknown, title: unknown) => {
    const date = parseDailyDate(dateInput);
    let noteId = notes.findIdByDailyDate(date);
    if (!noteId) {
      const id = randomUUID();
      transaction(() => {
        const folderId =
          folders.findIdByKind(DAILY_FOLDER_KIND) ??
          foldersService.create(DAILY_FOLDER_NAME, DAILY_FOLDER_KIND).id;
        notes.insert({
          id,
          title: getDailyNoteTitle(title, date),
          folderId,
          dailyDate: date,
          now: Date.now(),
        });
      });
      noteId = id;
    }
    return find(noteId);
  };

  const duplicate = (sourceId: string) => {
    const source = find(sourceId);
    const id = randomUUID();
    transaction(() => {
      notes.insertCopy(sourceId, {
        id,
        title: getCopyTitle(source.title),
        // a copy isn't a daily note, so it can't stay in the daily notes
        // folder
        folderId: source.isDaily ? null : source.folderId,
        now: Date.now(),
      });
    });
    return find(id);
  };

  const update = (id: string, update: NoteUpdate) => {
    const note = find(id);
    assertUpToDate(note, update.baseUpdatedAt);
    const folderId =
      update.folderId !== undefined
        ? parseFolderId(update.folderId, note.isDaily)
        : undefined;
    const isFavorite =
      update.isFavorite !== undefined
        ? parseIsFavorite(update.isFavorite)
        : undefined;

    const fields: Parameters<NotesRepository["update"]>[1] = {};
    if (typeof update.title === "string") {
      fields.title = update.title.trim();
    }
    if (Array.isArray(update.elements)) {
      fields.elements = update.elements;
    }
    if (update.appState && typeof update.appState === "object") {
      fields.appState = update.appState;
    }
    if (update.thumbnail !== undefined) {
      fields.thumbnail = parseThumbnail(update.thumbnail);
    }

    transaction(() => {
      if (folderId !== undefined) {
        notes.move(id, folderId);
      }
      if (isFavorite !== undefined) {
        notes.setFavorite(id, isFavorite);
      }
      if (Object.keys(fields).length) {
        notes.update(id, fields, Date.now());
      }
      notes.addFiles(id, Object.values(update.files ?? {}));
      if (Array.isArray(update.elements)) {
        notes.removeFilesExcept(id, getReferencedFileIds(update.elements));
      }
    });

    return find(id);
  };

  /** deleted notes stay in the trash for 30 days, then go for good */
  const purgeTrash = () =>
    notes.deleteTrashedBefore(Date.now() - TRASH_RETENTION_MS);

  /** moves a note to the trash */
  const deleteNote = (id: string) => {
    find(id);
    notes.trash(id, Date.now());
    purgeTrash();
  };

  /**
   * moves several notes to the trash at once: all of them, or none if one is
   * missing
   */
  const deleteMany = (idsInput: unknown) => {
    const ids = parseNoteIds(idsInput);
    transaction(() => {
      const now = Date.now();
      for (const id of ids) {
        find(id);
        notes.trash(id, now);
      }
    });
    purgeTrash();
    return { deleted: ids.length };
  };

  const findTrashed = (id: string) => {
    const note = notes.findTrashed(id);
    if (!note) {
      throw new NotFoundError("note not found in the trash");
    }
    return note;
  };

  /**
   * takes a note out of the trash, back into its folder. A daily note gets
   * its day back if no other note took it meanwhile (else it comes back as
   * an ordinary note, in "Minhas notas")
   */
  const restore = (id: string) => {
    const note = findTrashed(id);
    transaction(() => {
      const date = note.deletedDailyDate;
      if (date && !notes.findIdByDailyDate(date)) {
        const folderId =
          (note.folderId && folders.find(note.folderId)?.id) ||
          folders.findIdByKind(DAILY_FOLDER_KIND) ||
          foldersService.create(DAILY_FOLDER_NAME, DAILY_FOLDER_KIND).id;
        notes.restore(id, { folderId, dailyDate: date });
        return;
      }
      const folder = note.folderId ? folders.find(note.folderId) : null;
      notes.restore(id, {
        folderId:
          folder && folder.kind !== DAILY_FOLDER_KIND ? folder.id : null,
        dailyDate: null,
      });
    });
    return find(id);
  };

  /** deletes a note of the trash for good */
  const deleteForever = (id: string) => {
    findTrashed(id);
    notes.delete(id);
  };

  /**
   * saves the thumbnail rendered for the scene of `baseUpdatedAt` (refused if
   * the note changed since), without bumping `updatedAt`
   */
  const saveThumbnail = (
    id: string,
    {
      thumbnail,
      baseUpdatedAt,
    }: Pick<NoteUpdate, "thumbnail" | "baseUpdatedAt">,
  ) => {
    const note = find(id);
    assertUpToDate(note, baseUpdatedAt);
    if (thumbnail === undefined) {
      throw new InvalidInputError("thumbnail is required");
    }
    notes.saveThumbnail(id, parseThumbnail(thumbnail));
    return find(id);
  };

  return {
    list: () => notes.list(),
    /**
     * by title and by the text written in the drawings (see `searchNotes`).
     * `folder`: only the notes in that folder and the folders inside it, or
     * the starred ones for "favoritas" (the gallery's "Favoritas")
     */
    search: (query: unknown, folder?: unknown, limit?: unknown) => {
      let searchable = notes.listSearchable();
      if (folder === FAVORITES_SCOPE) {
        searchable = searchable.filter(({ note }) => note.isFavorite);
      } else if (typeof folder === "string" && folder) {
        if (!folders.find(folder)) {
          throw new NotFoundError("folder not found");
        }
        const scope = getFolderWithSubfolders(folders.list(), folder);
        searchable = searchable.filter(
          ({ note }) => !!note.folderId && scope.has(note.folderId),
        );
      }
      return searchNotes(
        searchable,
        typeof query === "string" ? query : "",
        parseSearchLimit(limit),
      );
    },
    /** the notes that mention it with `@` (see `findBacklinks`) */
    backlinks: (id: string) => {
      find(id);
      return findBacklinks(id, notes.listMentionSources());
    },
    /** every note and the notes each mentions with `@` (see `buildNoteGraph`) */
    graph: () => buildNoteGraph(notes.listMentionSources()),
    saveThumbnail,
    load: (id: string) => {
      const note = notes.findWithScene(id);
      if (!note) {
        throw new NotFoundError("note not found");
      }
      return note;
    },
    create,
    findDaily,
    getOrCreateDaily,
    duplicate,
    update,
    delete: deleteNote,
    deleteMany,
    listTrash: () => {
      purgeTrash();
      return notes.listTrashed();
    },
    restore,
    deleteForever,
    emptyTrash: () => {
      notes.deleteAllTrashed();
    },
    findThumbnail: (id: string) => {
      const thumbnail = notes.findThumbnail(id);
      if (!thumbnail) {
        throw new NotFoundError("thumbnail not found");
      }
      return thumbnail;
    },
  };
};

export type NotesService = ReturnType<typeof createNotesService>;
