import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { DatabaseFiles, DatabaseSummary } from "./ports.mts";

/** e.g. `2026-12-02_15-04-05`, in local time (sortable, valid file name) */
const formatTimestamp = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(
    date.getSeconds(),
  )}`;
};

/** a directory of its own for temporary files, removed by `dispose` */
const createTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-notes-"));
  return {
    dir,
    dispose: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
};

/**
 * Exporting the whole database (every note, folder, the library and the
 * default colors) as a SQLite file, and importing one, e.g. on another
 * computer. Importing replaces all the data, after saving a backup of it in
 * `backupDir`.
 */
export const createDatabaseService = ({
  files,
  backupDir,
  now = () => new Date(),
}: {
  files: DatabaseFiles;
  backupDir: string;
  now?: () => Date;
}) => {
  /** checks the uploaded file in a copy, which the import then uses */
  const withPreparedCopy = <T extends unknown>(
    uploadedFile: string,
    fn: (prepared: string, summary: DatabaseSummary) => T,
  ) => {
    const temp = createTempDir();
    try {
      const prepared = path.join(temp.dir, "imported.db");
      fs.copyFileSync(uploadedFile, prepared);
      return fn(prepared, files.prepareImport(prepared));
    } finally {
      temp.dispose();
    }
  };

  return {
    /**
     * writes a snapshot of the database to a temporary file; call `dispose`
     * once it has been sent
     */
    exportSnapshot: () => {
      const temp = createTempDir();
      try {
        const file = path.join(temp.dir, "notes.db");
        files.snapshot(file);
        return {
          file,
          fileName: `excalidraw-notes_${formatTimestamp(now())}.db`,
          dispose: temp.dispose,
        };
      } catch (error) {
        temp.dispose();
        throw error;
      }
    },

    /** what importing `uploadedFile` would bring and replace, changing
     * nothing. Throws `InvalidInputError` if it isn't a notes database */
    inspectImport: (uploadedFile: string) =>
      withPreparedCopy(uploadedFile, (_, imported) => ({
        imported,
        current: files.summary(),
      })),

    /** replaces all the data by that of `uploadedFile`, after backing it up */
    importDatabase: (uploadedFile: string) =>
      withPreparedCopy(uploadedFile, (prepared, imported) => {
        const previous = files.summary();
        fs.mkdirSync(backupDir, { recursive: true });
        const baseName = `notes-antes-da-importacao_${formatTimestamp(now())}`;
        let backupFile = path.join(backupDir, `${baseName}.db`);
        // two imports within the same second
        for (let n = 2; fs.existsSync(backupFile); n++) {
          backupFile = path.join(backupDir, `${baseName}_${n}.db`);
        }
        // the backup must exist before anything is replaced
        files.snapshot(backupFile);
        files.replaceWith(prepared);
        return { imported, previous, backupFile };
      }),
  };
};

export type DatabaseService = ReturnType<typeof createDatabaseService>;
