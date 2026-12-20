import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createNotesApi } from "../notes-server/notesApi.mts";

import type { AddressInfo } from "node:net";

/**
 * Behavior of the local notes API (`/api/*`), route by route, including its
 * error statuses and messages: scripts and agents rely on it (see
 * `notes-server/README.md`).
 */

// 1×1 transparent PNG
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const PNG_DATA_URL = `data:image/png;base64,${PNG_BASE64}`;

let dir: string;
let dbFile: string;
let server: http.Server | null;
let baseURL: string;

const startServer = async () => {
  const api = createNotesApi(dbFile);
  server = http.createServer((req, res) =>
    api(req, res, () => {
      // requests the API doesn't handle fall through to the next handler
      res.statusCode = 418;
      res.end("next");
    }),
  );
  await new Promise<void>((resolve) => server!.listen(0, resolve));
  baseURL = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
};

const stopServer = async () => {
  await new Promise((resolve) => server?.close(resolve));
  server = null;
};

const request = async (
  method: string,
  url: string,
  body?: unknown,
  { raw }: { raw?: string } = {},
) => {
  const response = await fetch(`${baseURL}${url}`, {
    method,
    headers:
      body !== undefined || raw !== undefined
        ? { "Content-Type": "application/json" }
        : undefined,
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return {
    status: response.status,
    body: json,
    headers: response.headers,
  };
};

const createNote = async (fields: Record<string, unknown> = {}) =>
  (await request("POST", "/api/notes", fields)).body;

const createFolder = async (name: string) =>
  (await request("POST", "/api/folders", { name })).body;

/** waits so the next write gets a later `Date.now()` */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "notes-api-"));
  dbFile = path.join(dir, "notes.db");
  await startServer();
});

afterEach(async () => {
  await stopServer();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("notes API: routing", () => {
  it("passes requests outside its routes to the next handler", async () => {
    expect((await request("GET", "/")).status).toBe(418);
    expect((await request("GET", "/api/other")).status).toBe(418);
    expect((await request("GET", "/api/notesx")).status).toBe(418);
  });

  it("answers unknown methods and actions with 405", async () => {
    const note = await createNote();
    expect(await request("PATCH", "/api/notes")).toMatchObject({
      status: 405,
      body: { error: "method not allowed" },
    });
    expect((await request("POST", `/api/notes/${note.id}`)).status).toBe(405);
    expect((await request("GET", `/api/notes/${note.id}/other`)).status).toBe(
      405,
    );
    expect((await request("DELETE", "/api/library")).status).toBe(405);
    // deeper paths under the API's resources are unknown routes
    expect(await request("POST", "/api/folders/x/y")).toMatchObject({
      status: 404,
      body: { error: "not found" },
    });
  });

  it("rejects invalid JSON", async () => {
    expect(
      await request("POST", "/api/notes", undefined, { raw: "{nope" }),
    ).toMatchObject({ status: 400, body: { error: "invalid JSON" } });
  });

  it("sends JSON that isn't cached", async () => {
    const response = await request("GET", "/api/notes");
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("notes API: notes", () => {
  it("creates notes and lists them, most recently updated first", async () => {
    expect((await request("GET", "/api/notes")).body).toEqual([]);

    const created = await request("POST", "/api/notes", { title: "First" });
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      id: expect.any(String),
      title: "First",
      folderId: null,
      isDaily: false,
      isFavorite: false,
      createdAt: expect.any(Number),
      updatedAt: created.body.createdAt,
      hasThumbnail: false,
      needsThumbnail: false,
      thumbnailVersion: 0,
    });

    await tick();
    const second = await createNote();
    expect(second.title).toBe("");
    await tick();
    await request("PUT", `/api/notes/${created.body.id}`, { title: "First!" });

    const titles = (await request("GET", "/api/notes")).body.map(
      (note: { title: string }) => note.title,
    );
    expect(titles).toEqual(["First!", ""]);
  });

  it("creates notes inside a folder, but not inside the daily one", async () => {
    const folder = await createFolder("Work");
    expect((await createNote({ folderId: folder.id })).folderId).toBe(
      folder.id,
    );
    expect(
      await request("POST", "/api/notes", { folderId: "missing" }),
    ).toMatchObject({ status: 400, body: { error: "folder not found" } });

    const daily = await request("POST", "/api/notes/daily", {
      date: "2026-01-02",
    });
    expect(
      await request("POST", "/api/notes", { folderId: daily.body.folderId }),
    ).toMatchObject({
      status: 403,
      body: { error: "only daily notes can be in this folder" },
    });
  });

  it("loads a note with its scene", async () => {
    const note = await createNote({ title: "A" });
    expect((await request("GET", `/api/notes/${note.id}`)).body).toEqual({
      ...note,
      elements: [],
      appState: {},
      files: {},
    });
    expect(await request("GET", "/api/notes/missing")).toMatchObject({
      status: 404,
      body: { error: "note not found" },
    });
  });

  it("updates the title, scene and files", async () => {
    const note = await createNote();
    await tick();
    const elements = [
      { id: "a", type: "image", fileId: "f1" },
      { id: "b", type: "image", fileId: "f2" },
    ];
    const files = {
      f1: { id: "f1", dataURL: "data:x", mimeType: "image/png" },
      f2: { id: "f2", dataURL: "data:y", mimeType: "image/png" },
    };
    const updated = await request("PUT", `/api/notes/${note.id}`, {
      title: "  Trimmed  ",
      elements,
      appState: { viewBackgroundColor: "#fff" },
      files,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.title).toBe("Trimmed");
    expect(updated.body.updatedAt).toBeGreaterThan(note.updatedAt);

    const loaded = (await request("GET", `/api/notes/${note.id}`)).body;
    expect(loaded.elements).toEqual(elements);
    expect(loaded.appState).toEqual({ viewBackgroundColor: "#fff" });
    expect(loaded.files).toEqual(files);

    // files already stored are kept as they are
    await request("PUT", `/api/notes/${note.id}`, {
      files: { f1: { id: "f1", dataURL: "data:changed" } },
    });
    expect(
      (await request("GET", `/api/notes/${note.id}`)).body.files.f1.dataURL,
    ).toBe("data:x");

    // images no element references anymore are dropped
    await request("PUT", `/api/notes/${note.id}`, {
      elements: [elements[0]],
    });
    expect(
      Object.keys((await request("GET", `/api/notes/${note.id}`)).body.files),
    ).toEqual(["f1"]);

    expect(
      (await request("PUT", "/api/notes/missing", { title: "x" })).status,
    ).toBe(404);
  });

  it("stores, serves and clears thumbnails", async () => {
    const note = await createNote();
    expect(
      await request("GET", `/api/notes/${note.id}/thumbnail`),
    ).toMatchObject({ status: 404, body: { error: "thumbnail not found" } });

    const updated = await request("PUT", `/api/notes/${note.id}`, {
      thumbnail: PNG_DATA_URL,
    });
    expect(updated.body.hasThumbnail).toBe(true);
    const thumbnail = await fetch(`${baseURL}/api/notes/${note.id}/thumbnail`);
    expect(thumbnail.status).toBe(200);
    expect(thumbnail.headers.get("content-type")).toBe("image/png");
    expect(thumbnail.headers.get("cache-control")).toBe("no-cache");
    expect(Buffer.from(await thumbnail.arrayBuffer()).toString("base64")).toBe(
      PNG_BASE64,
    );

    expect(
      await request("PUT", `/api/notes/${note.id}`, { thumbnail: "nope" }),
    ).toMatchObject({ status: 400, body: { error: "invalid thumbnail" } });

    await request("PUT", `/api/notes/${note.id}`, { thumbnail: null });
    expect(
      (await request("GET", `/api/notes/${note.id}/thumbnail`)).status,
    ).toBe(404);
  });

  it("moves notes between folders without bumping updatedAt", async () => {
    const folder = await createFolder("Work");
    const note = await createNote();
    await tick();

    const moved = await request("PUT", `/api/notes/${note.id}`, {
      folderId: folder.id,
    });
    expect(moved.body.folderId).toBe(folder.id);
    expect(moved.body.updatedAt).toBe(note.updatedAt);

    const back = await request("PUT", `/api/notes/${note.id}`, {
      folderId: null,
    });
    expect(back.body.folderId).toBe(null);

    expect(
      await request("PUT", `/api/notes/${note.id}`, { folderId: "missing" }),
    ).toMatchObject({ status: 400, body: { error: "folder not found" } });
  });

  it("stars and unstars notes without bumping updatedAt", async () => {
    const note = await createNote({ title: "Plan" });
    await tick();

    const starred = await request("PUT", `/api/notes/${note.id}`, {
      isFavorite: true,
    });
    expect(starred.body).toMatchObject({
      isFavorite: true,
      updatedAt: note.updatedAt,
    });
    expect((await request("GET", "/api/notes")).body[0].isFavorite).toBe(true);
    expect(
      (await request("GET", `/api/notes/search?q=plan`)).body[0].isFavorite,
    ).toBe(true);

    // the editor can keep saving with the version it loaded
    expect(
      (
        await request("PUT", `/api/notes/${note.id}`, {
          title: "Plano",
          baseUpdatedAt: note.updatedAt,
        })
      ).status,
    ).toBe(200);

    // a copy isn't starred
    const copy = await request("POST", `/api/notes/${note.id}/duplicate`);
    expect(copy.body.isFavorite).toBe(false);

    const unstarred = await request("PUT", `/api/notes/${note.id}`, {
      isFavorite: false,
    });
    expect(unstarred.body.isFavorite).toBe(false);

    expect(
      await request("PUT", `/api/notes/${note.id}`, { isFavorite: "yes" }),
    ).toMatchObject({
      status: 400,
      body: { error: "isFavorite must be a boolean" },
    });
  });

  it("deletes a note", async () => {
    const note = await createNote();
    const response = await fetch(`${baseURL}/api/notes/${note.id}`, {
      method: "DELETE",
    });
    expect(response.status).toBe(204);
    expect((await request("GET", `/api/notes/${note.id}`)).status).toBe(404);
    expect((await request("DELETE", `/api/notes/${note.id}`)).status).toBe(404);
  });

  it("duplicates a note with its scene, images and thumbnail", async () => {
    const folder = await createFolder("Work");
    const note = await createNote({ title: "Plan", folderId: folder.id });
    await request("PUT", `/api/notes/${note.id}`, {
      elements: [{ id: "a", type: "image", fileId: "f1" }],
      appState: { zoom: { value: 2 } },
      files: { f1: { id: "f1", dataURL: "data:x" } },
      thumbnail: PNG_DATA_URL,
    });

    const copy = await request("POST", `/api/notes/${note.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body).toMatchObject({
      title: "Plan (cópia)",
      folderId: folder.id,
      isDaily: false,
      hasThumbnail: true,
    });
    expect(copy.body.id).not.toBe(note.id);
    const loaded = (await request("GET", `/api/notes/${copy.body.id}`)).body;
    expect(loaded.elements).toEqual([{ id: "a", type: "image", fileId: "f1" }]);
    expect(loaded.appState).toEqual({ zoom: { value: 2 } });
    expect(loaded.files).toEqual({ f1: { id: "f1", dataURL: "data:x" } });

    const untitled = await createNote();
    expect(
      (await request("POST", `/api/notes/${untitled.id}/duplicate`)).body.title,
    ).toBe("Sem título (cópia)");
    expect((await request("POST", "/api/notes/missing/duplicate")).status).toBe(
      404,
    );
  });
});

describe("notes API: daily notes", () => {
  it("creates the note of the day once, in the daily notes folder", async () => {
    const first = await request("POST", "/api/notes/daily", {
      date: "2026-03-04",
      title: "  Quarta  ",
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ title: "Quarta", isDaily: true });

    const folders = (await request("GET", "/api/folders")).body;
    expect(folders).toEqual([
      {
        id: first.body.folderId,
        name: "Notas Diárias",
        kind: "daily",
        parentId: null,
        createdAt: expect.any(Number),
        noteCount: 1,
      },
    ]);

    const again = await request("POST", "/api/notes/daily", {
      date: "2026-03-04",
      title: "Other",
    });
    expect(again.body.id).toBe(first.body.id);

    // a title defaults to the date; the daily folder is reused
    const other = await request("POST", "/api/notes/daily", {
      date: "2026-03-05",
    });
    expect(other.body.title).toBe("2026-03-05");
    expect(other.body.folderId).toBe(first.body.folderId);
  });

  it("finds the note of a day without creating it", async () => {
    expect(
      await request("GET", "/api/notes/daily?date=2026-03-04"),
    ).toMatchObject({ status: 200, body: null });
    expect((await request("GET", "/api/notes")).body).toEqual([]);

    const created = await request("POST", "/api/notes/daily", {
      date: "2026-03-04",
      title: "Quarta",
    });
    const found = await request("GET", "/api/notes/daily?date=2026-03-04");
    expect(found.body).toEqual(created.body);

    expect(await request("GET", "/api/notes/daily?date=hoje")).toMatchObject({
      status: 400,
      body: { error: "date must be YYYY-MM-DD" },
    });
  });

  it("validates the date", async () => {
    for (const date of [undefined, "2026-3-4", "hoje", 20260304]) {
      expect(await request("POST", "/api/notes/daily", { date })).toMatchObject(
        { status: 400, body: { error: "date must be YYYY-MM-DD" } },
      );
    }
  });

  it("keeps the daily folder for daily notes only", async () => {
    const daily = (
      await request("POST", "/api/notes/daily", { date: "2026-03-04" })
    ).body;
    const note = await createNote();
    expect(
      await request("PUT", `/api/notes/${note.id}`, {
        folderId: daily.folderId,
      }),
    ).toMatchObject({
      status: 403,
      body: { error: "only daily notes can be in this folder" },
    });

    // a daily note can leave its folder, and come back
    expect(
      (await request("PUT", `/api/notes/${daily.id}`, { folderId: null })).body
        .folderId,
    ).toBe(null);
    expect(
      (
        await request("PUT", `/api/notes/${daily.id}`, {
          folderId: daily.folderId,
        })
      ).body.folderId,
    ).toBe(daily.folderId);

    // a copy isn't a daily note: it goes to the root
    const copy = (await request("POST", `/api/notes/${daily.id}/duplicate`))
      .body;
    expect(copy).toMatchObject({ isDaily: false, folderId: null });
  });
});

describe("notes API: templates", () => {
  it("creates the templates folder once, as an app-managed folder", async () => {
    const first = await request("POST", "/api/folders/templates");
    expect(first).toMatchObject({
      status: 200,
      body: { name: "Modelos", kind: "templates", parentId: null },
    });
    const again = await request("POST", "/api/folders/templates");
    expect(again.body.id).toBe(first.body.id);
    expect(
      (await request("GET", "/api/folders")).body.filter(
        (folder: { kind: string | null }) => folder.kind === "templates",
      ),
    ).toHaveLength(1);

    // like the daily notes folder: no renaming, deleting or subfolders
    expect(
      await request("PUT", `/api/folders/${first.body.id}`, { name: "X" }),
    ).toMatchObject({ status: 403 });
    expect(
      await request("DELETE", `/api/folders/${first.body.id}`),
    ).toMatchObject({ status: 403 });
    expect(
      await request("POST", "/api/folders", {
        name: "Sub",
        parentId: first.body.id,
      }),
    ).toMatchObject({ status: 403 });
  });

  it("holds notes, but not daily notes", async () => {
    const templates = (await request("POST", "/api/folders/templates")).body;
    const created = await request("POST", "/api/notes", {
      title: "Reunião",
      folderId: templates.id,
    });
    expect(created).toMatchObject({
      status: 201,
      body: { folderId: templates.id },
    });
    const note = await createNote();
    expect(
      (
        await request("PUT", `/api/notes/${note.id}`, {
          folderId: templates.id,
        })
      ).body.folderId,
    ).toBe(templates.id);

    const daily = (
      await request("POST", "/api/notes/daily", { date: "2026-03-04" })
    ).body;
    expect(
      await request("PUT", `/api/notes/${daily.id}`, {
        folderId: templates.id,
      }),
    ).toMatchObject({
      status: 403,
      body: { error: "daily notes can't be templates" },
    });
  });
});

describe("notes API: deleting several notes", () => {
  it("deletes all the given notes", async () => {
    const a = await createNote({ title: "A" });
    await createNote({ title: "B" });
    const c = await createNote({ title: "C" });

    const response = await request("DELETE", "/api/notes", {
      ids: [a.id, c.id, a.id],
    });

    expect(response).toMatchObject({ status: 200, body: { deleted: 2 } });
    expect(
      (await request("GET", "/api/notes")).body.map(
        (note: { title: string }) => note.title,
      ),
    ).toEqual(["B"]);
  });

  it("deletes none if one of the notes doesn't exist", async () => {
    const a = await createNote({ title: "A" });
    await createNote({ title: "B" });

    expect(
      await request("DELETE", "/api/notes", { ids: [a.id, "missing"] }),
    ).toMatchObject({ status: 404, body: { error: "note not found" } });
    expect((await request("GET", "/api/notes")).body).toHaveLength(2);
  });

  it("rejects a missing or empty list of ids", async () => {
    await createNote({ title: "A" });

    for (const body of [{ ids: [] }, {}, { ids: [1] }, { ids: "x" }]) {
      expect(await request("DELETE", "/api/notes", body)).toMatchObject({
        status: 400,
        body: { error: "ids must be a non-empty array of note ids" },
      });
    }
    expect((await request("GET", "/api/notes")).body).toHaveLength(1);
  });
});

describe("notes API: trash", () => {
  const listTitles = async () =>
    (await request("GET", "/api/notes")).body.map(
      (note: { title: string }) => note.title,
    );
  const trashTitles = async () =>
    (await request("GET", "/api/notes/trash")).body.map(
      (note: { title: string }) => note.title,
    );

  it("keeps deleted notes in the trash, out of everything else", async () => {
    const folder = await createFolder("Trabalho");
    const note = await createNote({ title: "Plano", folderId: folder.id });
    await request("PUT", `/api/notes/${note.id}`, {
      elements: [{ id: "t", type: "text", text: "segredo @Outra" }],
    });
    const other = await createNote({ title: "Outra" });

    expect((await request("DELETE", `/api/notes/${note.id}`)).status).toBe(204);

    const trash = (await request("GET", "/api/notes/trash")).body;
    expect(trash).toMatchObject([
      {
        id: note.id,
        title: "Plano",
        folderId: folder.id,
        deletedAt: expect.any(Number),
        deletedDailyDate: null,
      },
    ]);
    expect((await request("GET", "/api/notes")).body).toMatchObject([
      { title: "Outra" },
    ]);
    expect((await request("GET", `/api/notes/${note.id}`)).status).toBe(404);
    expect((await request("GET", "/api/notes/search?q=segredo")).body).toEqual(
      [],
    );
    expect(
      (await request("GET", `/api/notes/${other.id}/backlinks`)).body,
    ).toEqual([]);
    expect((await request("GET", "/api/folders")).body).toMatchObject([
      { id: folder.id, noteCount: 0 },
    ]);
    // already in the trash
    expect((await request("DELETE", `/api/notes/${note.id}`)).status).toBe(404);
  });

  it("puts several deleted notes in the trash", async () => {
    const a = await createNote({ title: "A" });
    const b = await createNote({ title: "B" });
    await request("DELETE", "/api/notes", { ids: [a.id, b.id] });
    expect((await trashTitles()).sort()).toEqual(["A", "B"]);
  });

  it("restores a note into its folder", async () => {
    const folder = await createFolder("Trabalho");
    const note = await createNote({ title: "Plano", folderId: folder.id });
    await request("DELETE", `/api/notes/${note.id}`);

    const restored = await request("POST", `/api/notes/${note.id}/restore`);
    expect(restored).toMatchObject({
      status: 200,
      body: { id: note.id, title: "Plano", folderId: folder.id },
    });
    expect(await trashTitles()).toEqual([]);
    expect(await listTitles()).toEqual(["Plano"]);
    expect(
      (await request("POST", `/api/notes/${note.id}/restore`)).status,
    ).toBe(404);
  });

  it("restores into the folder above when its folder was deleted", async () => {
    const work = await createFolder("Trabalho");
    const clients = (
      await request("POST", "/api/folders", {
        name: "Clientes",
        parentId: work.id,
      })
    ).body;
    const note = await createNote({ title: "Plano", folderId: clients.id });
    await request("DELETE", `/api/notes/${note.id}`);
    await request("DELETE", `/api/folders/${clients.id}`);

    expect(
      (await request("POST", `/api/notes/${note.id}/restore`)).body,
    ).toMatchObject({ folderId: work.id });
  });

  it("gives a daily note its day back, unless the day has a new note", async () => {
    const first = (
      await request("POST", "/api/notes/daily", { date: "2026-03-04" })
    ).body;
    await request("DELETE", `/api/notes/${first.id}`);
    expect((await request("GET", "/api/notes/trash")).body[0]).toMatchObject({
      isDaily: false,
      deletedDailyDate: "2026-03-04",
    });

    // the day is free again
    expect(
      (await request("GET", "/api/notes/daily?date=2026-03-04")).body,
    ).toBeNull();
    expect(
      (await request("POST", `/api/notes/${first.id}/restore`)).body,
    ).toMatchObject({ isDaily: true, folderId: first.folderId });

    // deleted again, and the day gets a new note meanwhile
    await request("DELETE", `/api/notes/${first.id}`);
    const second = (
      await request("POST", "/api/notes/daily", { date: "2026-03-04" })
    ).body;
    expect(second.id).not.toBe(first.id);
    expect(
      (await request("POST", `/api/notes/${first.id}/restore`)).body,
    ).toMatchObject({ isDaily: false, folderId: null });
    expect(
      (await request("GET", "/api/notes/daily?date=2026-03-04")).body.id,
    ).toBe(second.id);
  });

  it("deletes a note for good, or the whole trash", async () => {
    const a = await createNote({ title: "A" });
    const b = await createNote({ title: "B" });
    const c = await createNote({ title: "C" });
    await request("DELETE", "/api/notes", { ids: [a.id, b.id, c.id] });

    // only a note in the trash
    const live = await createNote({ title: "D" });
    expect(
      (await request("DELETE", `/api/notes/${live.id}/forever`)).status,
    ).toBe(404);

    expect((await request("DELETE", `/api/notes/${a.id}/forever`)).status).toBe(
      204,
    );
    expect((await trashTitles()).sort()).toEqual(["B", "C"]);
    expect((await request("POST", `/api/notes/${a.id}/restore`)).status).toBe(
      404,
    );

    expect((await request("DELETE", "/api/notes/trash")).status).toBe(204);
    expect(await trashTitles()).toEqual([]);
    expect(await listTitles()).toEqual(["D"]);
  });

  it("deletes for good the notes in the trash for more than 30 days", async () => {
    const old = await createNote({ title: "Antiga" });
    const recent = await createNote({ title: "Recente" });
    await request("DELETE", "/api/notes", { ids: [old.id, recent.id] });
    await stopServer();
    const db = new DatabaseSync(dbFile);
    db.prepare("UPDATE notes SET deleted_at = ? WHERE id = ?").run(
      Date.now() - 31 * 24 * 60 * 60 * 1000,
      old.id,
    );
    db.close();
    await startServer();

    expect(await trashTitles()).toEqual(["Recente"]);
  });
});

describe("notes API: folders", () => {
  it("creates, lists, renames and deletes folders", async () => {
    const created = await request("POST", "/api/folders", { name: "  zeta " });
    expect(created).toMatchObject({
      status: 201,
      body: { name: "zeta", kind: null, noteCount: 0 },
    });
    await createFolder("Alpha");
    await request("POST", "/api/notes/daily", { date: "2026-01-01" });
    await createNote({ folderId: created.body.id });

    // app-managed folders first, then alphabetically (case-insensitive)
    expect(
      (await request("GET", "/api/folders")).body.map(
        (folder: { name: string; noteCount: number }) => [
          folder.name,
          folder.noteCount,
        ],
      ),
    ).toEqual([
      ["Notas Diárias", 1],
      ["Alpha", 0],
      ["zeta", 1],
    ]);

    const renamed = await request("PUT", `/api/folders/${created.body.id}`, {
      name: " Zeta ",
    });
    expect(renamed).toMatchObject({
      status: 200,
      body: { name: "Zeta", noteCount: 1 },
    });

    const note = (await request("GET", "/api/notes")).body.find(
      (note: { folderId: string }) => note.folderId === created.body.id,
    );
    const deleted = await fetch(`${baseURL}/api/folders/${created.body.id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    // its notes go back to the root
    expect((await request("GET", `/api/notes/${note.id}`)).body.folderId).toBe(
      null,
    );
  });

  it("validates folder names and ids", async () => {
    for (const body of [{}, { name: "   " }, { name: 3 }]) {
      expect(await request("POST", "/api/folders", body)).toMatchObject({
        status: 400,
        body: { error: "folder name is required" },
      });
    }
    const folder = await createFolder("Work");
    expect(
      (await request("PUT", `/api/folders/${folder.id}`, { name: "" })).status,
    ).toBe(400);
    expect(
      await request("PUT", "/api/folders/missing", { name: "x" }),
    ).toMatchObject({ status: 404, body: { error: "folder not found" } });
    expect((await request("DELETE", "/api/folders/missing")).status).toBe(404);
    expect((await request("POST", `/api/folders/${folder.id}`)).status).toBe(
      405,
    );
  });

  it("keeps folders inside folders, and moves them", async () => {
    const work = await createFolder("Work");
    const clients = (
      await request("POST", "/api/folders", {
        name: "Clients",
        parentId: work.id,
      })
    ).body;
    expect(clients).toMatchObject({ name: "Clients", parentId: work.id });
    expect(work.parentId).toBe(null);
    const acme = (
      await request("POST", "/api/folders", {
        name: "Acme",
        parentId: clients.id,
      })
    ).body;
    // notes go into any folder, however deep
    expect((await createNote({ folderId: acme.id })).folderId).toBe(acme.id);

    const home = await createFolder("Home");
    // moving keeps the name; renaming keeps the place
    expect(
      await request("PUT", `/api/folders/${clients.id}`, {
        parentId: home.id,
      }),
    ).toMatchObject({
      status: 200,
      body: { name: "Clients", parentId: home.id },
    });
    expect(
      (await request("PUT", `/api/folders/${clients.id}`, { name: "Clientes" }))
        .body,
    ).toMatchObject({ name: "Clientes", parentId: home.id });
    expect(
      (await request("PUT", `/api/folders/${clients.id}`, { parentId: null }))
        .body.parentId,
    ).toBe(null);
    expect(
      (await request("GET", "/api/folders")).body.find(
        (folder: { id: string }) => folder.id === acme.id,
      ).parentId,
    ).toBe(clients.id);
  });

  it("doesn't let a folder go inside itself", async () => {
    const a = await createFolder("A");
    const b = (
      await request("POST", "/api/folders", { name: "B", parentId: a.id })
    ).body;
    const c = (
      await request("POST", "/api/folders", { name: "C", parentId: b.id })
    ).body;
    const loop = {
      status: 400,
      body: { error: "a folder can't go inside itself" },
    };
    expect(
      await request("PUT", `/api/folders/${a.id}`, { parentId: a.id }),
    ).toMatchObject(loop);
    expect(
      await request("PUT", `/api/folders/${a.id}`, { parentId: c.id }),
    ).toMatchObject(loop);
    expect(
      await request("PUT", `/api/folders/${a.id}`, { parentId: "missing" }),
    ).toMatchObject({
      status: 400,
      body: { error: "parent folder not found" },
    });
    expect(
      await request("POST", "/api/folders", { name: "x", parentId: "missing" }),
    ).toMatchObject({
      status: 400,
      body: { error: "parent folder not found" },
    });
    // nothing moved
    expect(
      (await request("GET", "/api/folders")).body.map(
        (folder: { name: string; parentId: string | null }) => [
          folder.name,
          folder.parentId,
        ],
      ),
    ).toEqual([
      ["A", null],
      ["B", a.id],
      ["C", b.id],
    ]);
  });

  it("deletes a folder, moving what's inside up one level", async () => {
    const work = await createFolder("Work");
    const clients = (
      await request("POST", "/api/folders", {
        name: "Clients",
        parentId: work.id,
      })
    ).body;
    const acme = (
      await request("POST", "/api/folders", {
        name: "Acme",
        parentId: clients.id,
      })
    ).body;
    const note = await createNote({ folderId: clients.id });
    const deep = await createNote({ folderId: acme.id });

    expect((await request("DELETE", `/api/folders/${clients.id}`)).status).toBe(
      204,
    );
    expect((await request("GET", `/api/notes/${note.id}`)).body.folderId).toBe(
      work.id,
    );
    expect((await request("GET", `/api/notes/${deep.id}`)).body.folderId).toBe(
      acme.id,
    );
    const folders = (await request("GET", "/api/folders")).body;
    expect(
      folders.find((folder: { id: string }) => folder.id === acme.id).parentId,
    ).toBe(work.id);
    expect(
      folders.find((folder: { id: string }) => folder.id === work.id).noteCount,
    ).toBe(1);

    // at the root, what's inside goes to the root
    await request("DELETE", `/api/folders/${work.id}`);
    expect((await request("GET", `/api/notes/${note.id}`)).body.folderId).toBe(
      null,
    );
    expect((await request("GET", "/api/folders")).body).toMatchObject([
      { name: "Acme", parentId: null },
    ]);
  });

  it("protects the daily notes folder", async () => {
    const { folderId } = (
      await request("POST", "/api/notes/daily", { date: "2026-01-01" })
    ).body;
    const error = {
      status: 403,
      body: { error: "this folder can't be renamed or deleted" },
    };
    expect(
      await request("PUT", `/api/folders/${folderId}`, { name: "x" }),
    ).toMatchObject(error);
    expect(await request("DELETE", `/api/folders/${folderId}`)).toMatchObject(
      error,
    );
    // it stays at the root and holds no folders
    const work = await createFolder("Work");
    expect(
      await request("PUT", `/api/folders/${folderId}`, { parentId: work.id }),
    ).toMatchObject(error);
    expect(
      await request("POST", "/api/folders", { name: "x", parentId: folderId }),
    ).toMatchObject({
      status: 403,
      body: { error: "this folder can't hold other folders" },
    });
    expect(
      await request("PUT", `/api/folders/${work.id}`, { parentId: folderId }),
    ).toMatchObject({
      status: 403,
      body: { error: "this folder can't hold other folders" },
    });
  });
});

describe("notes API: shape library", () => {
  it("stores the library", async () => {
    expect(await request("GET", "/api/library")).toMatchObject({
      status: 200,
      body: null,
    });
    expect(
      await request("PUT", "/api/library", { libraryItems: "x" }),
    ).toMatchObject({
      status: 400,
      body: { error: "libraryItems must be an array" },
    });

    const library = { libraryItems: [{ id: "item", elements: [] }] };
    const saved = await fetch(`${baseURL}/api/library`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(library),
    });
    expect(saved.status).toBe(204);
    expect((await request("GET", "/api/library")).body).toEqual(library);
  });
});

describe("notes API: color defaults", () => {
  it("stores the default colors of each color picker", async () => {
    expect((await request("GET", "/api/color-defaults")).body).toEqual({});

    expect(
      await request("PUT", "/api/color-defaults/elementStroke", {
        defaults: [null, "#e03131", "", "#1971c2"],
      }),
    ).toMatchObject({
      status: 200,
      body: { elementStroke: [null, "#e03131", null, "#1971c2"] },
    });
    await request("PUT", "/api/color-defaults/stickyNoteBackground", {
      defaults: ["#ffec99"],
    });
    // replaces the slot's defaults
    expect(
      (
        await request("PUT", "/api/color-defaults/elementStroke", {
          defaults: [null, null, "#2f9e44"],
        })
      ).body,
    ).toEqual({
      elementStroke: [null, null, "#2f9e44"],
      stickyNoteBackground: ["#ffec99"],
    });
  });

  it("validates the slot and the colors", async () => {
    expect(
      await request("PUT", "/api/color-defaults/nope", { defaults: [] }),
    ).toMatchObject({ status: 404, body: { error: "unknown color picker" } });
    for (const defaults of ["x", new Array(21).fill("#000")]) {
      expect(
        await request("PUT", "/api/color-defaults/bucketFill", { defaults }),
      ).toMatchObject({
        status: 400,
        body: { error: "defaults must be an array of up to 20 colors" },
      });
    }
    for (const color of [3, "#".repeat(65)]) {
      expect(
        await request("PUT", "/api/color-defaults/bucketFill", {
          defaults: [color],
        }),
      ).toMatchObject({ status: 400, body: { error: "invalid color" } });
    }
    expect(
      (await request("GET", "/api/color-defaults/bucketFill")).status,
    ).toBe(405);
    expect((await request("PUT", "/api/color-defaults")).status).toBe(405);
  });
});

describe("notes API: database", () => {
  it("keeps the data across restarts", async () => {
    const note = await createNote({ title: "Persisted" });
    await stopServer();
    await startServer();
    expect((await request("GET", `/api/notes/${note.id}`)).body.title).toBe(
      "Persisted",
    );
  });

  it("migrates databases from before folders and daily notes", async () => {
    await stopServer();
    fs.rmSync(dbFile, { force: true });
    fs.rmSync(`${dbFile}-wal`, { force: true });
    fs.rmSync(`${dbFile}-shm`, { force: true });
    const old = new DatabaseSync(dbFile);
    old.exec(`
      CREATE TABLE notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '',
        elements TEXT NOT NULL DEFAULT '[]', app_state TEXT NOT NULL DEFAULT '{}',
        thumbnail BLOB, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO notes (id, title, created_at, updated_at)
        VALUES ('old', 'Old note', 1, 1);
      INSERT INTO notes (id, title, elements, created_at, updated_at)
        VALUES ('drawn', 'Drawn', '[{"id":"a"}]', 0, 0);
    `);
    old.close();

    await startServer();
    const notes = (await request("GET", "/api/notes")).body;
    // a scene without a thumbnail (e.g. saved through the API) needs one
    expect(notes[1]).toMatchObject({ id: "drawn", needsThumbnail: true });
    expect(notes.slice(0, 1)).toEqual([
      {
        id: "old",
        title: "Old note",
        folderId: null,
        isDaily: false,
        isFavorite: false,
        createdAt: 1,
        updatedAt: 1,
        hasThumbnail: false,
        needsThumbnail: false,
        thumbnailVersion: 0,
      },
    ]);
    expect(
      (await request("POST", "/api/notes/daily", { date: "2026-01-01" }))
        .status,
    ).toBe(200);
  });

  it("migrates databases from before folders inside folders", async () => {
    const note = await createNote({
      folderId: (await createFolder("Work")).id,
    });
    await stopServer();
    // the folders table of older versions: no parent_id
    const db = new DatabaseSync(dbFile);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE old_folders (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT UNIQUE,
        created_at INTEGER NOT NULL
      );
      INSERT INTO old_folders SELECT id, name, kind, created_at FROM folders;
      DROP TABLE folders;
      ALTER TABLE old_folders RENAME TO folders;
    `);
    db.close();

    await startServer();
    expect((await request("GET", "/api/folders")).body).toMatchObject([
      { name: "Work", parentId: null, noteCount: 1 },
    ]);
    const sub = await request("POST", "/api/folders", {
      name: "Sub",
      parentId: note.folderId,
    });
    expect(sub.body.parentId).toBe(note.folderId);
  });

  it("moves regular notes out of the daily folder on start", async () => {
    const daily = (
      await request("POST", "/api/notes/daily", { date: "2026-01-01" })
    ).body;
    const note = await createNote();
    await stopServer();
    // older versions allowed any note in the daily folder
    const db = new DatabaseSync(dbFile);
    db.prepare("UPDATE notes SET folder_id = ? WHERE id = ?").run(
      daily.folderId,
      note.id,
    );
    db.close();

    await startServer();
    expect((await request("GET", `/api/notes/${note.id}`)).body.folderId).toBe(
      null,
    );
    expect((await request("GET", `/api/notes/${daily.id}`)).body.folderId).toBe(
      daily.folderId,
    );
  });
});

describe("notes API: exporting and importing the database", () => {
  const upload = async (
    url: string,
    data: Uint8Array<ArrayBuffer> | string,
  ) => {
    const response = await fetch(`${baseURL}${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: data,
    });
    return { status: response.status, body: await response.json() };
  };

  const exportDatabase = async () => {
    const response = await fetch(`${baseURL}/api/database/export`);
    return {
      status: response.status,
      headers: response.headers,
      data: new Uint8Array(await response.arrayBuffer()),
    };
  };

  /** the titles of the notes, most recent first */
  const listTitles = async () =>
    (await request("GET", "/api/notes")).body.map(
      (note: { title: string }) => note.title,
    );

  const backupDir = () => path.join(dir, "backups");

  /** a database file, written with `sql` */
  const createDatabaseFile = (sql: string, journalMode = "DELETE") => {
    const file = path.join(dir, `other-${Math.random()}.db`);
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode = ${journalMode}`);
    db.exec(sql);
    db.close();
    return Uint8Array.from(fs.readFileSync(file));
  };

  /** fills the database with a bit of everything it stores */
  const createContent = async () => {
    const folder = await createFolder("Trabalho");
    const note = await createNote({ title: "Plano", folderId: folder.id });
    await request("PUT", `/api/notes/${note.id}`, {
      elements: [
        { id: "t", type: "text", text: "segredo" },
        { id: "i", type: "image", fileId: "f1" },
      ],
      appState: { viewBackgroundColor: "#fff" },
      files: { f1: { id: "f1", dataURL: "data:image" } },
      thumbnail: PNG_DATA_URL,
      isFavorite: true,
    });
    await request("PUT", "/api/library", {
      libraryItems: [{ id: "item", elements: [] }],
    });
    await request("PUT", "/api/color-defaults/elementStroke", {
      defaults: ["#e03131"],
    });
    return { folder, note };
  };

  it("exports the database as a SQLite file", async () => {
    await createContent();
    const exported = await exportDatabase();
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toBe(
      "application/vnd.sqlite3",
    );
    expect(exported.headers.get("content-disposition")).toMatch(
      /^attachment; filename="excalidraw-notes_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.db"$/,
    );
    expect(Buffer.from(exported.data.subarray(0, 16)).toString("latin1")).toBe(
      "SQLite format 3\0",
    );

    // a plain database file, readable on its own (nothing left in a WAL)
    const file = path.join(dir, "exported.db");
    fs.writeFileSync(file, exported.data);
    const db = new DatabaseSync(file, { readOnly: true });
    expect(db.prepare("SELECT title FROM notes").all()).toEqual([
      { title: "Plano" },
    ]);
    db.close();
  });

  it("imports an exported database, replacing all the data", async () => {
    const { folder, note } = await createContent();
    const exported = await exportDatabase();

    // what this computer has meanwhile
    await request("DELETE", `/api/notes/${note.id}`);
    await request("DELETE", `/api/folders/${folder.id}`);
    await createNote({ title: "Local" });
    await request("PUT", "/api/library", { libraryItems: [] });

    const imported = await upload("/api/database/import", exported.data);
    expect(imported).toMatchObject({
      status: 200,
      body: {
        imported: { noteCount: 1, folderCount: 1 },
        previous: { noteCount: 1, folderCount: 0 },
      },
    });

    expect(await listTitles()).toEqual(["Plano"]);
    expect((await request("GET", "/api/folders")).body).toMatchObject([
      { id: folder.id, name: "Trabalho", noteCount: 1 },
    ]);
    const restored = (await request("GET", `/api/notes/${note.id}`)).body;
    expect(restored).toMatchObject({
      folderId: folder.id,
      isFavorite: true,
      hasThumbnail: true,
      appState: { viewBackgroundColor: "#fff" },
      files: { f1: { id: "f1", dataURL: "data:image" } },
    });
    expect(
      (await fetch(`${baseURL}/api/notes/${note.id}/thumbnail`)).status,
    ).toBe(200);
    expect((await request("GET", "/api/library")).body).toEqual({
      libraryItems: [{ id: "item", elements: [] }],
    });
    expect((await request("GET", "/api/color-defaults")).body).toEqual({
      elementStroke: ["#e03131"],
    });
    // the drawings' text is searchable
    expect(
      (await request("GET", "/api/notes/search?q=segredo")).body.map(
        (result: { title: string }) => result.title,
      ),
    ).toEqual(["Plano"]);

    // the replaced data was backed up first, next to the database
    const { backupFile } = imported.body;
    expect(path.dirname(backupFile)).toBe(backupDir());
    expect(path.basename(backupFile)).toMatch(
      /^notes-antes-da-importacao_.+\.db$/,
    );
    const backup = new DatabaseSync(backupFile, { readOnly: true });
    // (the note deleted meanwhile is there too, in the trash)
    expect(
      backup.prepare("SELECT title FROM notes WHERE deleted_at IS NULL").all(),
    ).toEqual([{ title: "Local" }]);
    backup.close();
  });

  it("keeps the imported data after a restart", async () => {
    await createNote({ title: "Exportada" });
    const exported = await exportDatabase();
    await request("POST", "/api/notes", { title: "Local" });
    await upload("/api/database/import", exported.data);
    await stopServer();
    await startServer();
    expect(await listTitles()).toEqual(["Exportada"]);
  });

  it("keeps every backup", async () => {
    const exported = await exportDatabase();
    const first = await upload("/api/database/import", exported.data);
    const second = await upload("/api/database/import", exported.data);
    expect(first.body.backupFile).not.toBe(second.body.backupFile);
    expect(fs.readdirSync(backupDir())).toHaveLength(2);
  });

  it("tells what an import would bring, changing nothing", async () => {
    await createContent();
    const exported = await exportDatabase();
    await createNote({ title: "Local" });

    expect(await upload("/api/database/inspect", exported.data)).toEqual({
      status: 200,
      body: {
        imported: { noteCount: 1, folderCount: 1 },
        current: { noteCount: 2, folderCount: 1 },
      },
    });
    expect(await listTitles()).toEqual(["Local", "Plano"]);
    expect(fs.existsSync(backupDir())).toBe(false);
  });

  it("imports databases of older versions", async () => {
    const old = createDatabaseFile(`
      CREATE TABLE notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '',
        elements TEXT NOT NULL DEFAULT '[]', app_state TEXT NOT NULL DEFAULT '{}',
        thumbnail BLOB, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO notes (id, title, elements, created_at, updated_at)
        VALUES ('old', 'Antiga', '[{"id":"t","type":"text","text":"tesouro"}]', 1, 1);
    `);
    expect(await upload("/api/database/import", old)).toMatchObject({
      status: 200,
      body: { imported: { noteCount: 1, folderCount: 0 } },
    });
    expect((await request("GET", "/api/notes/old")).body).toMatchObject({
      title: "Antiga",
      folderId: null,
      isFavorite: false,
      needsThumbnail: true,
    });
    expect(
      (await request("GET", "/api/notes/search?q=tesouro")).body,
    ).toHaveLength(1);
  });

  it("imports folders inside folders, and older backups at the root", async () => {
    const work = await createFolder("Work");
    const clients = (
      await request("POST", "/api/folders", {
        name: "Clients",
        parentId: work.id,
      })
    ).body;
    const exported = await exportDatabase();
    await request("DELETE", `/api/folders/${clients.id}`);
    expect((await upload("/api/database/import", exported.data)).status).toBe(
      200,
    );
    expect(
      (await request("GET", "/api/folders")).body.find(
        (folder: { id: string }) => folder.id === clients.id,
      ).parentId,
    ).toBe(work.id);

    // a backup from before folders could hold folders
    const old = createDatabaseFile(`
      CREATE TABLE folders (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT UNIQUE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '',
        elements TEXT NOT NULL DEFAULT '[]', app_state TEXT NOT NULL DEFAULT '{}',
        thumbnail BLOB, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL
      );
      INSERT INTO folders (id, name, created_at) VALUES ('f', 'Faculdade', 1);
      INSERT INTO notes (id, title, created_at, updated_at, folder_id)
        VALUES ('n', 'Aula', 1, 1, 'f');
    `);
    expect(await upload("/api/database/import", old)).toMatchObject({
      status: 200,
      body: { imported: { noteCount: 1, folderCount: 1 } },
    });
    expect((await request("GET", "/api/folders")).body).toMatchObject([
      { id: "f", name: "Faculdade", parentId: null, noteCount: 1 },
    ]);
  });

  it("imports a copy of the app's own database file (WAL mode)", async () => {
    const copy = createDatabaseFile(
      `CREATE TABLE notes (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '',
        elements TEXT NOT NULL DEFAULT '[]', app_state TEXT NOT NULL DEFAULT '{}',
        thumbnail BLOB, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      INSERT INTO notes (id, title, created_at, updated_at)
        VALUES ('copied', 'Copiada', 1, 1);`,
      "WAL",
    );
    expect((await upload("/api/database/import", copy)).status).toBe(200);
    expect(await listTitles()).toEqual(["Copiada"]);
  });

  it("refuses files that aren't notes databases, changing nothing", async () => {
    await createNote({ title: "Local" });
    const exported = await exportDatabase();

    for (const action of ["inspect", "import"]) {
      expect(await upload(`/api/database/${action}`, "not a database")).toEqual(
        { status: 400, body: { error: "not a SQLite database" } },
      );
      expect(
        await upload(
          `/api/database/${action}`,
          createDatabaseFile("CREATE TABLE other (id TEXT)"),
        ),
      ).toEqual({ status: 400, body: { error: "not a notes database" } });
      // cut short, e.g. a download that didn't finish
      const truncated = await upload(
        `/api/database/${action}`,
        exported.data.subarray(0, 4096),
      );
      expect(truncated.status).toBe(400);
      expect(await upload(`/api/database/${action}`, new Uint8Array())).toEqual(
        { status: 400, body: { error: "empty body" } },
      );
    }

    expect(await listTitles()).toEqual(["Local"]);
    expect(fs.existsSync(backupDir())).toBe(false);
  });

  it("answers unknown methods and actions", async () => {
    expect((await request("POST", "/api/database/export")).status).toBe(405);
    expect((await request("GET", "/api/database/import")).status).toBe(405);
    expect((await request("GET", "/api/database/inspect")).status).toBe(405);
    expect((await request("GET", "/api/database")).status).toBe(404);
    expect((await request("GET", "/api/database/other")).status).toBe(404);
    expect((await request("GET", "/api/database/export/x")).status).toBe(404);
  });
});

describe("notes API: concurrent changes", () => {
  it("refuses changes made on an outdated version of the note", async () => {
    const note = await createNote({ title: "Shared" });
    await tick();
    // another window saves first
    const other = (
      await request("PUT", `/api/notes/${note.id}`, {
        elements: [{ id: "theirs" }],
        baseUpdatedAt: note.updatedAt,
      })
    ).body;
    expect(other.updatedAt).toBeGreaterThan(note.updatedAt);

    expect(
      await request("PUT", `/api/notes/${note.id}`, {
        elements: [{ id: "mine" }],
        baseUpdatedAt: note.updatedAt,
      }),
    ).toMatchObject({
      status: 409,
      body: { error: "note was changed elsewhere" },
    });
    expect(
      (await request("GET", `/api/notes/${note.id}`)).body.elements,
    ).toEqual([{ id: "theirs" }]);

    // up to date: saved
    await tick();
    expect(
      (
        await request("PUT", `/api/notes/${note.id}`, {
          elements: [{ id: "mine" }],
          baseUpdatedAt: other.updatedAt,
        })
      ).status,
    ).toBe(200);
  });

  it("always writes without a base version, and validates it", async () => {
    const note = await createNote();
    await tick();
    await request("PUT", `/api/notes/${note.id}`, { title: "Changed" });
    expect(
      (await request("PUT", `/api/notes/${note.id}`, { title: "Again" }))
        .status,
    ).toBe(200);
    expect(
      await request("PUT", `/api/notes/${note.id}`, {
        title: "x",
        baseUpdatedAt: "yesterday",
      }),
    ).toMatchObject({
      status: 400,
      body: { error: "baseUpdatedAt must be a number" },
    });
  });
});

describe("notes API: thumbnails to render", () => {
  it("flags notes whose scene changed without a thumbnail", async () => {
    const note = await createNote();
    expect(note.needsThumbnail).toBe(false);

    const saved = await request("PUT", `/api/notes/${note.id}`, {
      elements: [{ id: "a" }],
    });
    expect(saved.body.needsThumbnail).toBe(true);
    const copy = await request("POST", `/api/notes/${note.id}/duplicate`);
    expect(copy.body.needsThumbnail).toBe(true);

    const withThumbnail = await request("PUT", `/api/notes/${note.id}`, {
      elements: [{ id: "b" }],
      thumbnail: PNG_DATA_URL,
    });
    expect(withThumbnail.body).toMatchObject({
      hasThumbnail: true,
      needsThumbnail: false,
      thumbnailVersion: 1,
    });

    // other changes don't outdate the thumbnail
    const renamed = await request("PUT", `/api/notes/${note.id}`, {
      title: "Renamed",
      appState: { zoom: { value: 2 } },
    });
    expect(renamed.body.needsThumbnail).toBe(false);
  });

  it("saves a thumbnail without bumping updatedAt", async () => {
    const note = await createNote();
    const saved = (
      await request("PUT", `/api/notes/${note.id}`, {
        elements: [{ id: "a" }],
      })
    ).body;
    await tick();

    const response = await request("PUT", `/api/notes/${note.id}/thumbnail`, {
      thumbnail: PNG_DATA_URL,
      baseUpdatedAt: saved.updatedAt,
    });
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      hasThumbnail: true,
      needsThumbnail: false,
      updatedAt: saved.updatedAt,
      thumbnailVersion: saved.thumbnailVersion + 1,
    });
    const thumbnail = await fetch(`${baseURL}/api/notes/${note.id}/thumbnail`);
    expect(Buffer.from(await thumbnail.arrayBuffer()).toString("base64")).toBe(
      PNG_BASE64,
    );

    // an empty scene has no thumbnail
    expect(
      (
        await request("PUT", `/api/notes/${note.id}/thumbnail`, {
          thumbnail: null,
        })
      ).body,
    ).toMatchObject({ hasThumbnail: false, needsThumbnail: false });
  });

  it("refuses a thumbnail of an outdated scene, and validates it", async () => {
    const note = await createNote();
    await tick();
    await request("PUT", `/api/notes/${note.id}`, { elements: [{ id: "a" }] });

    expect(
      await request("PUT", `/api/notes/${note.id}/thumbnail`, {
        thumbnail: PNG_DATA_URL,
        baseUpdatedAt: note.updatedAt,
      }),
    ).toMatchObject({
      status: 409,
      body: { error: "note was changed elsewhere" },
    });
    expect(
      (await request("GET", `/api/notes/${note.id}`)).body.needsThumbnail,
    ).toBe(true);

    expect(
      await request("PUT", `/api/notes/${note.id}/thumbnail`, {}),
    ).toMatchObject({ status: 400, body: { error: "thumbnail is required" } });
    expect(
      await request("PUT", `/api/notes/${note.id}/thumbnail`, {
        thumbnail: "nope",
      }),
    ).toMatchObject({ status: 400, body: { error: "invalid thumbnail" } });
    expect(
      (
        await request("PUT", "/api/notes/missing/thumbnail", {
          thumbnail: null,
        })
      ).status,
    ).toBe(404);
  });
});

describe("notes API: search", () => {
  const text = (id: string, value: string, extra = {}) => ({
    id,
    type: "text",
    text: value,
    originalText: value,
    ...extra,
  });

  const createDrawnNote = async (title: string, elements: unknown[]) => {
    const note = await createNote({ title });
    await request("PUT", `/api/notes/${note.id}`, { elements });
    await tick();
    return note;
  };

  const search = async (q: string) =>
    (await request("GET", `/api/notes/search?q=${encodeURIComponent(q)}`))
      .body as {
      id: string;
      title: string;
      matchedIn: string | null;
      snippet: string | null;
      attachment?: {
        elementId: string;
        kind: string;
        name: string | null;
        page: number | null;
      };
    }[];

  const card = (id: string, title: string | undefined, lines: string[]) => ({
    id,
    type: "image",
    fileId: `file-${id}`,
    customData: {
      excalidrawNotesCard: {
        v: 1,
        title,
        width: 440,
        blocks: lines.map((line) => ({ type: "p", text: line })),
      },
    },
  });

  const pdfPage = (id: string, name: string, page: number, value: string) => ({
    id,
    type: "image",
    fileId: `file-${id}`,
    locked: true,
    customData: { attachment: { name, page, text: value } },
  });

  it("finds notes by title and by the text in their drawings", async () => {
    await createDrawnNote("Reunião de equipe", [text("a", "pauta")]);
    await createDrawnNote("Ideias", [
      text("b", "Uma reunião com o cliente sobre o orçamento do projeto"),
      { id: "f", type: "frame", name: "Slide da reunião" },
    ]);
    await createDrawnNote("Compras", [text("c", "leite, pão")]);

    // case and accents don't matter; titles first
    expect(
      (await search("REUNIAO")).map(({ title, matchedIn }) => [
        title,
        matchedIn,
      ]),
    ).toEqual([
      ["Reunião de equipe", "title"],
      ["Ideias", "content"],
    ]);
    const [, content] = await search("reuniao");
    expect(content.snippet).toBe(
      // the drawing's texts, one after the other
      "Uma reunião com o cliente sobre o orçamento do projeto Slide da reunião",
    );

    // every word has to match, in the title or the drawing
    expect((await search("ideias orcamento")).map((r) => r.title)).toEqual([
      "Ideias",
    ]);
    expect(await search("ideias leite")).toEqual([]);
    // frame names count as text
    expect((await search("slide")).map((r) => r.title)).toEqual(["Ideias"]);
  });

  it("ignores deleted text and follows the drawing's changes", async () => {
    const note = await createDrawnNote("Nota", [
      text("a", "segredo", { isDeleted: true }),
    ]);
    expect(await search("segredo")).toEqual([]);

    await request("PUT", `/api/notes/${note.id}`, {
      elements: [text("a", "segredo revelado")],
    });
    expect((await search("revelado")).map((r) => r.title)).toEqual(["Nota"]);
    const copy = (await request("POST", `/api/notes/${note.id}/duplicate`))
      .body;
    expect((await search("revelado")).map((r) => r.title)).toEqual([
      copy.title,
      "Nota",
    ]);
  });

  it("lists the most recent notes without a query", async () => {
    await createNote({ title: "Velha" });
    await tick();
    await createNote({ title: "Nova" });
    const results = await search("");
    expect(results.map((r) => r.title)).toEqual(["Nova", "Velha"]);
    expect(results[0]).toMatchObject({ matchedIn: null, snippet: null });
  });

  it("searches within a folder and the folders inside it", async () => {
    const folder = async (name: string, parentId: string | null = null) =>
      (await request("POST", "/api/folders", { name, parentId })).body;
    const work = await folder("Trabalho");
    const clients = await folder("Clientes", work.id);
    const acme = await folder("Acme", clients.id);
    const home = await folder("Casa");
    await createNote({ title: "Plano Trabalho", folderId: work.id });
    await tick();
    await createNote({ title: "Plano Acme", folderId: acme.id });
    await tick();
    await createNote({ title: "Plano Casa", folderId: home.id });
    await tick();
    const loose = await createNote({ title: "Plano solto" });
    await request("PUT", `/api/notes/${loose.id}`, { isFavorite: true });

    const searchIn = async (q: string, folderId: string) =>
      (
        await request(
          "GET",
          `/api/notes/search?q=${encodeURIComponent(q)}&folder=${folderId}`,
        )
      ).body.map((note: { title: string }) => note.title);

    // the folder's notes and those of the folders inside it, however deep
    expect(await searchIn("plano", work.id)).toEqual([
      "Plano Acme",
      "Plano Trabalho",
    ]);
    expect(await searchIn("plano", clients.id)).toEqual(["Plano Acme"]);
    expect(await searchIn("", home.id)).toEqual(["Plano Casa"]);
    // "favoritas": the starred notes, wherever they are
    expect(await searchIn("plano", "favoritas")).toEqual(["Plano solto"]);
    // without a folder: every note
    expect((await search("plano")).length).toBe(4);

    expect(
      await request("GET", "/api/notes/search?q=plano&folder=nope"),
    ).toMatchObject({ status: 404, body: { error: "folder not found" } });
  });

  it("returns up to 30 results, or up to the limit asked for", async () => {
    for (let i = 0; i < 35; i++) {
      await createNote({ title: `Rascunho ${i}` });
    }
    const count = async (query: string) =>
      (await request("GET", `/api/notes/search?q=rascunho${query}`)).body
        .length;
    expect(await count("")).toBe(30);
    expect(await count("&limit=1000")).toBe(35);
    expect(await count("&limit=5")).toBe(5);
    // not a number (or too small): the default
    expect(await count("&limit=abc")).toBe(30);
    expect(await count("&limit=0")).toBe(30);
  });

  it("finds notes by the text inside their cards and PDF pages", async () => {
    await createDrawnNote("Lista 3", [
      text("t", "lista-criptografia.pdf · 2 páginas"),
      pdfPage("p1", "lista-criptografia.pdf", 1, "Cifra de bloco e de fluxo"),
      pdfPage(
        "p2",
        "lista-criptografia.pdf",
        2,
        "Parte 2\n6. Compare SHA-256 e bcrypt para guardar senhas.",
      ),
    ]);
    await createDrawnNote("Ideias do app", [
      card("c", "plano-do-tcc.md", [
        "Plano do TCC",
        "Ler 3 artigos sobre grafos",
      ]),
    ]);
    await createDrawnNote("Reunião", [
      text("r", "estudar grafos de conhecimento"),
    ]);

    expect(await search("BCRYPT senhas")).toEqual([
      expect.objectContaining({
        title: "Lista 3",
        matchedIn: "attachment",
        snippet: expect.stringContaining("bcrypt para guardar senhas"),
        attachment: {
          elementId: "p2",
          kind: "pdf",
          name: "lista-criptografia.pdf",
          page: 2,
        },
      }),
    ]);
    // found in the drawing's text and in an attachment: most recent first
    expect(
      (await search("grafos")).map(({ title, matchedIn, attachment }) => [
        title,
        matchedIn,
        attachment?.name ?? null,
      ]),
    ).toEqual([
      ["Reunião", "content", null],
      ["Ideias do app", "attachment", "plano-do-tcc.md"],
    ]);
    // the card's file name is searchable too, and words may be in the title
    expect((await search("ideias plano-do-tcc"))[0]).toMatchObject({
      title: "Ideias do app",
      matchedIn: "attachment",
    });
    expect((await search("ideias app"))[0]).toMatchObject({
      matchedIn: "title",
    });
  });

  it("forgets the text of edited and deleted attachments", async () => {
    const note = await createDrawnNote("Nota", [
      card("c", undefined, ["tesouro escondido"]),
    ]);
    expect((await search("tesouro")).map((r) => r.title)).toEqual(["Nota"]);

    await request("PUT", `/api/notes/${note.id}`, {
      elements: [card("c", undefined, ["outra coisa"])],
    });
    expect(await search("tesouro")).toEqual([]);
    // a card without a file name goes by its first line
    expect((await search("outra"))[0].attachment).toMatchObject({
      kind: "card",
      name: "outra coisa",
    });

    await request("PUT", `/api/notes/${note.id}`, {
      elements: [{ ...card("c", undefined, ["outra coisa"]), isDeleted: true }],
    });
    expect(await search("outra")).toEqual([]);
  });

  it("finds a duplicated note by its attachments", async () => {
    const note = await createDrawnNote("Original", [
      pdfPage("p", "contrato.pdf", 1, "cláusula de rescisão"),
    ]);
    const copy = (await request("POST", `/api/notes/${note.id}/duplicate`))
      .body;
    expect((await search("rescisao")).map((r) => r.id).sort()).toEqual(
      [note.id, copy.id].sort(),
    );
  });

  it("indexes the attachments of existing databases", async () => {
    await stopServer();
    const old = new DatabaseSync(dbFile);
    old.exec(`ALTER TABLE notes DROP COLUMN attachment_texts`);
    old
      .prepare(
        `INSERT INTO notes (id, title, elements, created_at, updated_at)
         VALUES ('old', 'Antiga', ?, 1, 1)`,
      )
      .run(JSON.stringify([card("c", "receita.md", ["bolo de cenoura"])]));
    old.close();
    await startServer();
    expect(await search("cenoura")).toEqual([
      expect.objectContaining({ title: "Antiga", matchedIn: "attachment" }),
    ]);
  });

  it("indexes the drawings of existing databases", async () => {
    await stopServer();
    const old = new DatabaseSync(dbFile);
    old.exec(`ALTER TABLE notes DROP COLUMN content_text`);
    old.exec(`INSERT INTO notes (id, title, elements, created_at, updated_at)
      VALUES ('old', 'Antiga', '[{"id":"t","type":"text","text":"tesouro"}]', 1, 1)`);
    old.close();
    await startServer();
    expect((await search("tesouro")).map((r) => r.title)).toEqual(["Antiga"]);
  });
});

describe("notes API: notes that mention a note", () => {
  const text = (id: string, value: string, extra = {}) => ({
    id,
    type: "text",
    text: value,
    originalText: value,
    ...extra,
  });

  const draw = async (noteId: string, elements: unknown[]) => {
    await request("PUT", `/api/notes/${noteId}`, { elements });
    await tick();
  };

  const backlinks = async (noteId: string) =>
    (await request("GET", `/api/notes/${noteId}/backlinks`)).body as {
      id: string;
      title: string;
      dailyDate: string | null;
      mentions: number;
      snippet: { before: string; mention: string; after: string };
      ambiguous: boolean;
    }[];

  it("lists the notes with @its title, daily notes first", async () => {
    const graph = await createNote({ title: "Grafo" });
    const other = await createNote({ title: "Outra nota" });
    const today = (
      await request("POST", "/api/notes/daily", { date: "2026-12-08" })
    ).body;
    const tomorrow = (
      await request("POST", "/api/notes/daily", { date: "2026-12-09" })
    ).body;
    await draw(today.id, [
      text("a", "Hoje estudei o @Grafo e\nrevisei o @grafo de novo."),
    ]);
    await draw(other.id, [text("b", "ver @grafo")]);
    await draw(tomorrow.id, [text("c", "Amanhã: @Grafo")]);
    // the note itself, deleted text and e-mail addresses don't count
    await draw(graph.id, [text("d", "eu mesmo @Grafo")]);
    await createNote({ title: "Sem menção" }).then((note) =>
      draw(note.id, [
        text("e", "@Grafo", { isDeleted: true }),
        text("f", "lucas@grafo.com"),
      ]),
    );

    const results = await backlinks(graph.id);
    expect(results.map((r) => [r.title, r.dailyDate, r.mentions])).toEqual([
      [tomorrow.title, "2026-12-09", 1],
      [today.title, "2026-12-08", 2],
      ["Outra nota", null, 1],
    ]);
    // the text around the first mention, on one line
    expect(results[1].snippet).toEqual({
      before: "Hoje estudei o ",
      mention: "@Grafo",
      after: " e revisei o @grafo de novo.",
    });
    expect(results[0]).toMatchObject({ isDaily: true, ambiguous: false });
  });

  it("follows links picked from the suggestions and title changes", async () => {
    const first = await createNote({ title: "Ideias" });
    const second = await createNote({ title: "Ideias" });
    const note = await createNote({ title: "Nota" });
    // typed: may mean either note with that title
    await draw(note.id, [text("a", "@Ideias")]);
    expect((await backlinks(first.id))[0]).toMatchObject({
      title: "Nota",
      ambiguous: true,
    });
    expect((await backlinks(second.id)).length).toBe(1);

    // picked from the suggestions: only that one
    await draw(note.id, [
      text("a", "@Ideias", {
        customData: { noteLinks: [{ label: "Ideias", noteId: second.id }] },
      }),
    ]);
    expect(await backlinks(first.id)).toEqual([]);
    expect((await backlinks(second.id))[0].ambiguous).toBe(false);

    // renamed: the picked link still points to it, typed ones don't
    await request("PUT", `/api/notes/${second.id}`, { title: "Projetos" });
    expect((await backlinks(second.id)).map((r) => r.title)).toEqual(["Nota"]);
    await draw(note.id, [text("a", "@Ideias")]);
    expect(await backlinks(second.id)).toEqual([]);
    expect((await backlinks(first.id)).map((r) => r.title)).toEqual(["Nota"]);
  });

  it("keeps the mentions of copies, and answers 404 for missing notes", async () => {
    const graph = await createNote({ title: "Grafo" });
    const note = await createNote({ title: "Nota" });
    await draw(note.id, [text("a", "@grafo")]);
    const copy = (await request("POST", `/api/notes/${note.id}/duplicate`))
      .body;
    expect((await backlinks(graph.id)).map((r) => r.id).sort()).toEqual(
      [note.id, copy.id].sort(),
    );
    expect(await request("GET", "/api/notes/missing/backlinks")).toMatchObject({
      status: 404,
      body: { error: "note not found" },
    });
  });

  it("indexes the drawings of existing databases", async () => {
    const graph = await createNote({ title: "Grafo" });
    await stopServer();
    const old = new DatabaseSync(dbFile);
    old.exec(`ALTER TABLE notes DROP COLUMN mention_sources`);
    old.exec(`INSERT INTO notes (id, title, elements, created_at, updated_at)
      VALUES ('old', 'Antiga', '[{"id":"t","type":"text","text":"sobre o @Grafo"}]', 1, 1)`);
    old.close();
    await startServer();
    expect((await backlinks(graph.id)).map((r) => r.title)).toEqual(["Antiga"]);
  });
});

describe("notes API: map of the notes", () => {
  const text = (id: string, value: string, extra = {}) => ({
    id,
    type: "text",
    text: value,
    originalText: value,
    ...extra,
  });

  const draw = async (noteId: string, elements: unknown[]) => {
    await request("PUT", `/api/notes/${noteId}`, { elements });
    await tick();
  };

  type Graph = {
    notes: { id: string; title: string; dailyDate: string | null }[];
    links: {
      source: string;
      target: string;
      mentions: number;
      ambiguous: boolean;
    }[];
  };
  const graph = async () =>
    (await request("GET", "/api/notes/graph")).body as Graph;

  const sortLinks = (links: Graph["links"]) =>
    [...links].sort((a, b) =>
      `${a.source}${a.target}`.localeCompare(`${b.source}${b.target}`),
    );

  it("lists every note and one link per pair and direction", async () => {
    const map = await createNote({ title: "Mapa" });
    const ideas = await createNote({ title: "Ideias de app" });
    const alone = await createNote({ title: "Sozinha" });
    const today = (
      await request("POST", "/api/notes/daily", { date: "2026-12-19" })
    ).body;
    await draw(today.id, [
      text("a", "Hoje: @Mapa e @ideias-de-app."),
      text("b", "De novo o @mapa"),
    ]);
    await draw(map.id, [
      text("a", "volta para @Ideias de app e eu mesmo @Mapa"),
      text("b", "@Ideias", { isDeleted: true }),
    ]);

    const result = await graph();
    expect(result.notes.map((note) => note.id).sort()).toEqual(
      [map.id, ideas.id, alone.id, today.id].sort(),
    );
    expect(result.notes.find((note) => note.id === today.id)).toMatchObject({
      dailyDate: "2026-12-19",
      isDaily: true,
    });
    expect(sortLinks(result.links)).toEqual(
      sortLinks([
        { source: today.id, target: map.id, mentions: 2, ambiguous: false },
        { source: today.id, target: ideas.id, mentions: 1, ambiguous: false },
        { source: map.id, target: ideas.id, mentions: 1, ambiguous: false },
      ]),
    );
  });

  it("links a typed title shared by several notes to each of them", async () => {
    const first = await createNote({ title: "Ideias" });
    const second = await createNote({ title: "Ideias" });
    const note = await createNote({ title: "Nota" });
    await draw(note.id, [text("a", "@Ideias")]);
    expect(sortLinks((await graph()).links)).toEqual(
      sortLinks([
        { source: note.id, target: first.id, mentions: 1, ambiguous: true },
        { source: note.id, target: second.id, mentions: 1, ambiguous: true },
      ]),
    );

    // picked from the suggestions: only that one
    await draw(note.id, [
      text("a", "@Ideias", {
        customData: { noteLinks: [{ label: "Ideias", noteId: second.id }] },
      }),
    ]);
    expect((await graph()).links).toEqual([
      { source: note.id, target: second.id, mentions: 1, ambiguous: false },
    ]);

    // deleted: no link left to it
    await request("DELETE", `/api/notes/${second.id}`);
    expect((await graph()).links).toEqual([
      { source: note.id, target: first.id, mentions: 1, ambiguous: false },
    ]);
  });
});
