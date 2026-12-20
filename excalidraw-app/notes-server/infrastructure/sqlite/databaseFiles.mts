/**
 * The database as a whole file: snapshots (exports and backups) and
 * replacing the data by that of another database file (imports).
 */

import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { InvalidInputError } from "../../domain/errors.mts";

import { openDatabase } from "./database.mts";

import type {
  DatabaseFiles,
  DatabaseSummary,
  RunInTransaction,
} from "../../application/ports.mts";

/** the first bytes of every SQLite 3 database file */
const SQLITE_HEADER = "SQLite format 3\0";

/** the tables holding data, parents first (foreign keys) */
const DATA_TABLES = [
  "folders",
  "notes",
  "note_files",
  "library",
  "color_top_pick_defaults",
] as const;

/** columns a file needs to be a notes database, from its first version */
const REQUIRED_NOTE_COLUMNS = [
  "id",
  "title",
  "elements",
  "app_state",
  "created_at",
  "updated_at",
];

const IMPORTED_SCHEMA = "imported";

const getColumns = (db: DatabaseSync, table: string, schema = "main") =>
  (
    db.prepare(`PRAGMA "${schema}".table_info("${table}")`).all() as {
      name: string;
    }[]
  ).map((column) => column.name);

const getSummary = (db: DatabaseSync): DatabaseSummary => {
  const count = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
      count: number;
    })!.count;
  // the notes in the trash don't count (older databases have no trash)
  const notes = getColumns(db, "notes").includes("deleted_at")
    ? "notes WHERE deleted_at IS NULL"
    : "notes";
  return { noteCount: count(notes), folderCount: count("folders") };
};

const hasSQLiteHeader = (file: string) => {
  const header = Buffer.alloc(SQLITE_HEADER.length);
  const fd = fs.openSync(file, "r");
  try {
    const read = fs.readSync(fd, header, 0, header.length, 0);
    return (
      read === header.length && header.toString("latin1") === SQLITE_HEADER
    );
  } finally {
    fs.closeSync(fd);
  }
};

/** throws `InvalidInputError` unless `file` holds a readable notes database */
const checkNotesDatabase = (file: string) => {
  if (!hasSQLiteHeader(file)) {
    throw new InvalidInputError("not a SQLite database");
  }
  let db: DatabaseSync | null = null;
  try {
    // not read-only: a copy of an app's `notes.db` is in WAL mode, which
    // needs to create its side files to be read
    db = new DatabaseSync(file);
    // a file from elsewhere: don't let its schema run functions
    db.exec("PRAGMA trusted_schema = OFF");
    const integrity = db.prepare("PRAGMA integrity_check").all() as {
      integrity_check: string;
    }[];
    if (integrity[0]?.integrity_check !== "ok") {
      throw new InvalidInputError("the database is corrupted");
    }
    const columns = new Set(getColumns(db, "notes"));
    if (!REQUIRED_NOTE_COLUMNS.every((column) => columns.has(column))) {
      throw new InvalidInputError("not a notes database");
    }
  } catch (error) {
    if (error instanceof InvalidInputError) {
      throw error;
    }
    throw new InvalidInputError(
      `unreadable database: ${(error as Error).message}`,
    );
  } finally {
    db?.close();
  }
};

export const createDatabaseFiles = (
  db: DatabaseSync,
  transaction: RunInTransaction,
): DatabaseFiles => ({
  summary: () => getSummary(db),

  snapshot: (file) => {
    // includes what's still in the WAL, and leaves out free pages
    db.prepare("VACUUM INTO ?").run(file);
  },

  prepareImport: (file) => {
    checkNotesDatabase(file);
    let imported: DatabaseSync | null = null;
    try {
      // the same migrations as when the app opens an older database
      imported = openDatabase(file);
      const summary = getSummary(imported);
      // back to a single file (no WAL left), to be attached
      imported.exec("PRAGMA journal_mode = DELETE");
      return summary;
    } catch (error) {
      throw new InvalidInputError(
        `unreadable notes database: ${(error as Error).message}`,
      );
    } finally {
      imported?.close();
    }
  },

  replaceWith: (file) => {
    db.prepare(`ATTACH DATABASE ? AS ${IMPORTED_SCHEMA}`).run(file);
    try {
      transaction(() => {
        // children first, so foreign keys hold at every step
        for (const table of [...DATA_TABLES].reverse()) {
          db.exec(`DELETE FROM main.${table}`);
        }
        for (const table of DATA_TABLES) {
          // the imported file was migrated: same columns, unless it comes
          // from a newer version (its extra columns are left out)
          const importedColumns = new Set(
            getColumns(db, table, IMPORTED_SCHEMA),
          );
          const columns = getColumns(db, table)
            .filter((column) => importedColumns.has(column))
            .map((column) => `"${column}"`)
            .join(", ");
          db.exec(
            `INSERT INTO main.${table} (${columns})
             SELECT ${columns} FROM ${IMPORTED_SCHEMA}.${table}`,
          );
        }
      });
    } finally {
      db.exec(`DETACH DATABASE ${IMPORTED_SCHEMA}`);
    }
  },
});
