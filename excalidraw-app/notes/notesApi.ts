import type { ExcalidrawElement } from "@excalidraw/element/types";
import type { LibraryPersistedData } from "@excalidraw/excalidraw/data/library";
import type {
  AppState,
  BinaryFiles,
  ColorTopPicksDefaults,
  ColorTopPicksSlot,
} from "@excalidraw/excalidraw/types";

const API_URL = "/api";

export type NoteSummary = {
  id: string;
  title: string;
  folderId: string | null;
  /** created by "Nota de hoje"; the only notes allowed in "Notas Diárias" */
  isDaily: boolean;
  /** starred: listed first, and in the gallery's "Favoritas" folder */
  isFavorite: boolean;
  createdAt: number;
  updatedAt: number;
  hasThumbnail: boolean;
  /** the scene changed since the thumbnail was rendered (or has none yet,
   * e.g. created through the API) */
  needsThumbnail: boolean;
  /** changes with each thumbnail saved */
  thumbnailVersion: number;
};

/** a note in the trash */
export type TrashedNote = NoteSummary & {
  /** when it went to the trash */
  deletedAt: number;
  /** a daily note's day (it gets it back when restored, if still free) */
  deletedDailyDate: string | null;
};

export type SearchResult = NoteSummary & {
  /** where the query was found (`null`: no query, most recent notes) */
  matchedIn: "title" | "content" | "attachment" | null;
  /** an excerpt of the drawing's text around the match */
  snippet: string | null;
  /** the attachment the snippet comes from, when found in one */
  attachment?: {
    elementId: string;
    kind: "card" | "pdf";
    /** the card's title, or the PDF's file name */
    name: string | null;
    page: number | null;
  };
};

/** a note that mentions another with `@` (`GET /api/notes/:id/backlinks`) */
export type Backlink = NoteSummary & {
  /** YYYY-MM-DD of daily notes */
  dailyDate: string | null;
  /** how many times it mentions the note */
  mentions: number;
  /** the text around the first mention, on one line */
  snippet: { before: string; mention: string; after: string };
  /** the mention is a title other notes have too: it may mean one of them */
  ambiguous: boolean;
};

/** the map of the notes (`GET /api/notes/graph`) */
export type NoteGraph = {
  notes: (NoteSummary & {
    /** YYYY-MM-DD of daily notes */
    dailyDate: string | null;
  })[];
  /** `source` mentions `target` with `@`, `mentions` times; `ambiguous`:
   * typed with a title other notes have too */
  links: {
    source: string;
    target: string;
    mentions: number;
    ambiguous: boolean;
  }[];
};

export type Folder = {
  id: string;
  name: string;
  /**
   * set for app-managed folders (can't be renamed, moved or deleted, and
   * hold no folders). "favorites" isn't stored: the gallery lists the
   * starred notes from every folder in it. "templates" ("Modelos") holds
   * the notes new ones can start from
   */
  kind: "daily" | "favorites" | "templates" | null;
  /** the folder holding this one (`null`: at the root) */
  parentId: string | null;
  createdAt: number;
  /** notes directly inside (not in its subfolders) */
  noteCount: number;
};

/** id (in the URL and the search) of the gallery's "Favoritas": the starred
 * notes of every folder */
export const FAVORITES_FOLDER_ID = "favoritas";

/** separates the folders of a path, e.g. "Trabalho › Clientes" */
export const FOLDER_PATH_SEPARATOR = " › ";

/** the folders from the root down to `folderId`, itself included */
export const getFolderAncestry = (
  folders: readonly Folder[],
  folderId: string | null,
) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const path: Folder[] = [];
  // a broken chain (or a loop) stops the walk instead of hanging
  for (
    let folder = folderId ? byId.get(folderId) : undefined;
    folder && !path.includes(folder);
    folder = folder.parentId ? byId.get(folder.parentId) : undefined
  ) {
    path.unshift(folder);
  }
  return path;
};

/** each folder's full path, e.g. "Trabalho › Clientes", by id */
export const getFolderPaths = (folders: readonly Folder[]) =>
  new Map(
    folders.map((folder) => [
      folder.id,
      getFolderAncestry(folders, folder.id)
        .map((folder) => folder.name)
        .join(FOLDER_PATH_SEPARATOR),
    ]),
  );

/** whether `folderId` is `ancestorId` or a folder inside it, however deep */
export const isFolderInside = (
  folders: readonly Folder[],
  folderId: string | null,
  ancestorId: string,
) =>
  getFolderAncestry(folders, folderId).some(
    (folder) => folder.id === ancestorId,
  );

export type Note = NoteSummary & {
  elements: ExcalidrawElement[];
  appState: Partial<AppState>;
  files: BinaryFiles;
};

export type NoteUpdate = {
  title?: string;
  /** moves the note into a folder (`null`: out of any folder) */
  folderId?: string | null;
  elements?: readonly ExcalidrawElement[];
  appState?: Partial<AppState>;
  /** only files not yet stored for the note need to be sent */
  files?: BinaryFiles;
  /** PNG data URL, or `null` to clear */
  thumbnail?: string | null;
  /** `updatedAt` of the version edited: refused (409) if it changed since */
  baseUpdatedAt?: number;
};

/** an error answer of the notes API */
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** the note changed elsewhere since the version the update was made on */
export const isConflictError = (error: unknown) =>
  error instanceof ApiError && error.status === 409;

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers:
      init?.headers ??
      (init?.body ? { "Content-Type": "application/json" } : undefined),
  });
  if (!response.ok) {
    const { error } = await response
      .json()
      .catch(() => ({ error: response.statusText }));
    throw new ApiError(
      response.status,
      error || `Request failed (${response.status})`,
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
};

export const notesApi = {
  list: () => request<NoteSummary[]>("/notes"),
  /**
   * every note, by title and by the text written in its drawing. `folderId`:
   * only in that folder and the folders inside it ("favoritas": the starred
   * notes)
   */
  search: (
    query: string,
    init?: RequestInit,
    folderId?: string | null,
    /** how many results at most (the server's default: 30) */
    limit?: number,
  ) =>
    request<SearchResult[]>(
      `/notes/search?q=${encodeURIComponent(query)}${
        folderId ? `&folder=${encodeURIComponent(folderId)}` : ""
      }${limit ? `&limit=${limit}` : ""}`,
      init,
    ),
  get: (id: string) => request<Note>(`/notes/${id}`),
  /** the notes that mention it with `@`: daily notes first, newest first */
  graph: (init?: RequestInit) => request<NoteGraph>("/notes/graph", init),
  backlinks: (id: string, init?: RequestInit) =>
    request<Backlink[]>(`/notes/${id}/backlinks`, init),
  create: (title = "", folderId: string | null = null) =>
    request<NoteSummary>("/notes", {
      method: "POST",
      body: JSON.stringify({ title, folderId }),
    }),
  /** the note of the given day, or `null` if it wasn't created yet */
  findDaily: (date: string, init?: RequestInit) =>
    request<NoteSummary | null>(
      `/notes/daily?date=${encodeURIComponent(date)}`,
      init,
    ),
  /** gets the note of the given day, creating it in "Notas Diárias" if needed */
  daily: (date: string, title: string) =>
    request<NoteSummary>("/notes/daily", {
      method: "POST",
      body: JSON.stringify({ date, title }),
    }),
  update: (id: string, update: NoteUpdate) =>
    request<NoteSummary>(`/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify(update),
    }),
  /** saves a rendered thumbnail without bumping `updatedAt`; refused (409)
   * if the note changed since `baseUpdatedAt` */
  saveThumbnail: (
    id: string,
    thumbnail: string | null,
    baseUpdatedAt?: number,
  ) =>
    request<NoteSummary>(`/notes/${id}/thumbnail`, {
      method: "PUT",
      body: JSON.stringify({ thumbnail, baseUpdatedAt }),
    }),
  duplicate: (id: string) =>
    request<NoteSummary>(`/notes/${id}/duplicate`, { method: "POST" }),
  move: (id: string, folderId: string | null) =>
    request<NoteSummary>(`/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify({ folderId }),
    }),
  /** stars or unstars a note, without bumping `updatedAt` */
  setFavorite: (id: string, isFavorite: boolean) =>
    request<NoteSummary>(`/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify({ isFavorite }),
    }),
  /** moves the note to the trash (see `trash`) */
  remove: (id: string) => request<void>(`/notes/${id}`, { method: "DELETE" }),
  /** moves all the given notes to the trash, or none if one doesn't exist */
  removeMany: (ids: readonly string[]) =>
    request<{ deleted: number }>("/notes", {
      method: "DELETE",
      body: JSON.stringify({ ids }),
    }),
  /** the notes in the trash (30 days, then deleted for good), most
   * recently deleted first */
  trash: () => request<TrashedNote[]>("/notes/trash"),
  /** takes a note out of the trash, back into its folder */
  restore: (id: string) =>
    request<NoteSummary>(`/notes/${id}/restore`, { method: "POST" }),
  /** deletes a note of the trash for good */
  removeForever: (id: string) =>
    request<void>(`/notes/${id}/forever`, { method: "DELETE" }),
  /** deletes every note of the trash for good */
  emptyTrash: () => request<void>("/notes/trash", { method: "DELETE" }),
  thumbnailURL: (note: NoteSummary) =>
    `${API_URL}/notes/${note.id}/thumbnail?v=${note.thumbnailVersion}`,
};

export const foldersApi = {
  list: () => request<Folder[]>("/folders"),
  /** `parentId`: the folder to create it in (`null`: the root) */
  create: (name: string, parentId: string | null = null) =>
    request<Folder>("/folders", {
      method: "POST",
      body: JSON.stringify({ name, parentId }),
    }),
  rename: (id: string, name: string) =>
    request<Folder>(`/folders/${id}`, {
      method: "PUT",
      body: JSON.stringify({ name }),
    }),
  /** into another folder (`null`: to the root) */
  move: (id: string, parentId: string | null) =>
    request<Folder>(`/folders/${id}`, {
      method: "PUT",
      body: JSON.stringify({ parentId }),
    }),
  /** what's inside (notes and folders) moves up one level, not deleted */
  remove: (id: string) => request<void>(`/folders/${id}`, { method: "DELETE" }),
  /** "Modelos", created the first time it's needed */
  templates: () => request<Folder>("/folders/templates", { method: "POST" }),
};

export const libraryApi = {
  load: () => request<LibraryPersistedData | null>("/library"),
  save: (data: LibraryPersistedData) =>
    request<void>("/library", { method: "PUT", body: JSON.stringify(data) }),
};

/** default colors of the color pickers' top picks, shared by all notes */
export const colorDefaultsApi = {
  load: () => request<ColorTopPicksDefaults>("/color-defaults"),
  /** replaces the slot's defaults (`null`: built-in color); returns all */
  save: (slot: ColorTopPicksSlot, defaults: readonly (string | null)[]) =>
    request<ColorTopPicksDefaults>(`/color-defaults/${slot}`, {
      method: "PUT",
      body: JSON.stringify({ defaults }),
    }),
};

/** how much a notes database holds */
export type DatabaseSummary = { noteCount: number; folderCount: number };

const sendFile = <T>(path: string, file: Blob) =>
  request<T>(path, {
    method: "POST",
    body: file,
    headers: { "Content-Type": "application/octet-stream" },
  });

/**
 * The whole database (notes, folders, library, default colors) as a SQLite
 * file: a backup, or to move the notes to another computer
 */
export const databaseApi = {
  /** a snapshot of the database, with its suggested file name */
  export: async () => {
    const response = await fetch(`${API_URL}/database/export`);
    if (!response.ok) {
      const { error } = await response
        .json()
        .catch(() => ({ error: response.statusText }));
      throw new ApiError(response.status, error);
    }
    const fileName =
      response.headers
        .get("Content-Disposition")
        ?.match(/filename="([^"]+)"/)?.[1] ?? "excalidraw-notes.db";
    return { blob: await response.blob(), fileName };
  },
  /** what importing `file` would bring and replace (400 if it isn't a notes
   * database); changes nothing */
  inspect: (file: Blob) =>
    sendFile<{ imported: DatabaseSummary; current: DatabaseSummary }>(
      "/database/inspect",
      file,
    ),
  /** replaces all the data by that of `file`, after backing it up on the
   * server, in `backupFile` */
  import: (file: Blob) =>
    sendFile<{
      imported: DatabaseSummary;
      previous: DatabaseSummary;
      backupFile: string;
    }>("/database/import", file),
};
