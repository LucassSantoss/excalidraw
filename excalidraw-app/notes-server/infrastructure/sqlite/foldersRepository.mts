import type { DatabaseSync } from "node:sqlite";

import type { FoldersRepository } from "../../application/ports.mts";
import type { Folder } from "../../domain/folders.mts";

type FolderRow = {
  id: string;
  name: string;
  kind: string | null;
  parent_id: string | null;
  created_at: number;
  note_count: number;
};

const toFolder = (row: FolderRow): Folder => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  parentId: row.parent_id,
  createdAt: row.created_at,
  noteCount: row.note_count,
});

export const createFoldersRepository = (
  db: DatabaseSync,
): FoldersRepository => {
  const list = db.prepare(
    `SELECT f.id, f.name, f.kind, f.parent_id, f.created_at, COUNT(n.id) AS note_count
     FROM folders f
       LEFT JOIN notes n ON n.folder_id = f.id AND n.deleted_at IS NULL
     GROUP BY f.id
     -- app-managed folders first, then alphabetically
     ORDER BY f.kind IS NULL, f.name COLLATE NOCASE`,
  );
  const find = db.prepare(
    `SELECT f.id, f.name, f.kind, f.parent_id, f.created_at,
       (SELECT COUNT(*) FROM notes n
        WHERE n.folder_id = f.id AND n.deleted_at IS NULL) AS note_count
     FROM folders f WHERE f.id = ?`,
  );
  const findIdByKind = db.prepare(`SELECT id FROM folders WHERE kind = ?`);
  const insert = db.prepare(
    `INSERT INTO folders (id, name, kind, parent_id, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const rename = db.prepare(`UPDATE folders SET name = ? WHERE id = ?`);
  const move = db.prepare(`UPDATE folders SET parent_id = ? WHERE id = ?`);
  // what's inside moves up into the parent of the deleted folder
  const moveNotesUp = db.prepare(
    `UPDATE notes SET folder_id = (SELECT parent_id FROM folders WHERE id = ?)
     WHERE folder_id = ?`,
  );
  const moveFoldersUp = db.prepare(
    `UPDATE folders SET parent_id = (SELECT parent_id FROM folders WHERE id = ?)
     WHERE parent_id = ?`,
  );
  const deleteFolder = db.prepare(`DELETE FROM folders WHERE id = ?`);

  return {
    list: () => (list.all() as FolderRow[]).map(toFolder),
    find: (id) => {
      const row = find.get(id) as FolderRow | undefined;
      return row ? toFolder(row) : null;
    },
    findIdByKind: (kind) =>
      (findIdByKind.get(kind) as { id: string } | undefined)?.id ?? null,
    insert: ({ id, name, kind, parentId, now }) => {
      insert.run(id, name, kind, parentId, now);
    },
    rename: (id, name) => {
      rename.run(name, id);
    },
    move: (id, parentId) => {
      move.run(parentId, id);
    },
    // in a transaction (`FoldersService.delete`)
    delete: (id) => {
      moveNotesUp.run(id, id);
      moveFoldersUp.run(id, id);
      deleteFolder.run(id);
    },
  };
};
