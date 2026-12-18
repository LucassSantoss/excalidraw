/**
 * The local notes API backed by SQLite: wires the layers together
 * (see `README.md` for the routes and the code layout).
 *
 * Exposes a connect-style middleware handling `/api/notes/*`, `/api/folders/*`,
 * `/api/library`, `/api/color-defaults/*` and `/api/database/*`, used by the Vite dev server
 * (`vite.config.mts`), the standalone production server (`server.mts`) and
 * the macOS app (`desktop/`).
 */

import path from "node:path";

import { createColorDefaultsService } from "./application/colorDefaultsService.mts";
import { createDatabaseService } from "./application/databaseService.mts";
import { createFoldersService } from "./application/foldersService.mts";
import { createLibraryService } from "./application/libraryService.mts";
import { createNotesService } from "./application/notesService.mts";
import { createColorDefaultsRepository } from "./infrastructure/sqlite/colorDefaultsRepository.mts";
import { createDatabaseFiles } from "./infrastructure/sqlite/databaseFiles.mts";
import {
  createTransaction,
  openDatabase,
} from "./infrastructure/sqlite/database.mts";
import { createFoldersRepository } from "./infrastructure/sqlite/foldersRepository.mts";
import { createLibraryRepository } from "./infrastructure/sqlite/libraryRepository.mts";
import { createNotesRepository } from "./infrastructure/sqlite/notesRepository.mts";
import { createApiHandler } from "./presentation/http/apiHandler.mts";

export const createNotesApi = (dbFile: string) => {
  const db = openDatabase(dbFile);
  const transaction = createTransaction(db);

  const notes = createNotesRepository(db);
  const folders = createFoldersRepository(db);

  const foldersService = createFoldersService({ folders, transaction });
  return createApiHandler({
    notes: createNotesService({
      notes,
      folders,
      foldersService,
      transaction,
    }),
    folders: foldersService,
    library: createLibraryService({ library: createLibraryRepository(db) }),
    colorDefaults: createColorDefaultsService({
      colorDefaults: createColorDefaultsRepository(db),
      transaction,
    }),
    database: createDatabaseService({
      files: createDatabaseFiles(db, transaction),
      // next to the database, e.g. in the macOS app's Application Support
      backupDir: path.join(path.dirname(dbFile), "backups"),
    }),
  });
};
