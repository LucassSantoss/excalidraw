import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import { HttpError, methodNotAllowed, receiveFile, sendJSON } from "./http.mts";

import type { RouteRequest } from "./http.mts";
import type { DatabaseService } from "../../application/databaseService.mts";

const MAX_IMPORT_SIZE = 4 * 1024 * 1024 * 1024; // 4GB

/** runs `fn` with the request body saved to a temporary file */
const withUploadedFile = async <T extends unknown>(
  req: RouteRequest["req"],
  fn: (file: string) => T,
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-notes-"));
  try {
    const file = path.join(dir, "upload.db");
    await receiveFile(req, file, MAX_IMPORT_SIZE);
    return fn(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** `/api/database/export`, `/api/database/inspect`, `/api/database/import` */
export const createDatabaseRoutes =
  (database: DatabaseService) =>
  async ({ req, res, method, id: action }: RouteRequest) => {
    if (action === "export") {
      if (method !== "GET") {
        throw methodNotAllowed();
      }
      const snapshot = database.exportSnapshot();
      try {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/vnd.sqlite3");
        res.setHeader("Content-Length", fs.statSync(snapshot.file).size);
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${snapshot.fileName}"`,
        );
        res.setHeader("Cache-Control", "no-store");
        await pipeline(fs.createReadStream(snapshot.file), res);
      } finally {
        snapshot.dispose();
      }
      return;
    }
    if (action === "inspect" || action === "import") {
      if (method !== "POST") {
        throw methodNotAllowed();
      }
      return sendJSON(
        res,
        200,
        await withUploadedFile(req, (file) =>
          action === "inspect"
            ? database.inspectImport(file)
            : database.importDatabase(file),
        ),
      );
    }
    throw new HttpError(404, "not found");
  };
