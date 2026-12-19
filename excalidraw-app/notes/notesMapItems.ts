/**
 * What the map of the notes shows (see `NotesMap.tsx`): the notes, their
 * folders, the `@` links between notes and the line from each note (and
 * folder) to the folder holding it. Pure: no DOM.
 */

import { getDegrees, getNeighborhood, getNodeRadius } from "./noteGraphLayout";

import type { Folder, NoteGraph } from "./notesApi";

export type MapNote = NoteGraph["notes"][number];

export type MapItem =
  | {
      kind: "note";
      id: string;
      note: MapNote;
      /** `@` links, both directions */
      degree: number;
      radius: number;
      /** the color of its top folder (`null`: not in a folder) */
      colorIndex: number | null;
    }
  | {
      kind: "folder";
      /** `folder:<folder id>`, apart from the notes' ids */
      id: string;
      folder: Folder;
      /** the notes inside it and in its subfolders, all of them */
      noteCount: number;
      radius: number;
      colorIndex: number | null;
    };

export type MapLink = {
  kind: "mention" | "folder";
  source: string;
  target: string;
  /** how many times `source` mentions `target` (folder lines: 0) */
  mentions: number;
  ambiguous: boolean;
  distance?: number;
  strength?: number;
};

/** how many colors the folders take turns with (see `NotesMap.scss`) */
export const FOLDER_COLORS = 8;

export const folderItemId = (folderId: string) => `folder:${folderId}`;

export const getFolderRadius = (noteCount: number) =>
  Math.min(17, 10 + 1.5 * Math.sqrt(noteCount));

/**
 * A color for each folder at the root, by name, and for the folders inside
 * them the color of the one at the root; the daily notes' folder has none
 */
export const getFolderColors = (folders: readonly Folder[]) => {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const roots = folders
    .filter((folder) => !folder.parentId && folder.kind !== "daily")
    .sort((a, b) => a.name.localeCompare(b.name));
  const rootColor = new Map(
    roots.map((folder, index) => [folder.id, index % FOLDER_COLORS]),
  );
  const colors = new Map<string, number | null>();
  for (const folder of folders) {
    // up to the root (a broken chain or a loop stops the walk)
    let top = folder;
    const seen = new Set<string>();
    while (top.parentId && byId.has(top.parentId) && !seen.has(top.id)) {
      seen.add(top.id);
      top = byId.get(top.parentId)!;
    }
    colors.set(folder.id, rootColor.get(top.id) ?? null);
  }
  return colors;
};

export const buildMapItems = ({
  graph,
  folders,
  scope,
  currentNoteId,
  showUnlinked,
  showFolders,
}: {
  graph: NoteGraph;
  folders: readonly Folder[];
  /** `around`: the notes up to two `@` links from `currentNoteId` */
  scope: "all" | "around";
  currentNoteId: string | null;
  /** the notes without `@` links too (with `scope` "all") */
  showUnlinked: boolean;
  showFolders: boolean;
}): { items: MapItem[]; links: MapLink[] } => {
  const degrees = getDegrees(graph.links);
  const colors = getFolderColors(folders);
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));

  const around =
    scope === "around" &&
    currentNoteId &&
    graph.notes.some((note) => note.id === currentNoteId)
      ? getNeighborhood(currentNoteId, graph.links, 2)
      : null;
  const notes = graph.notes.filter((note) =>
    around
      ? around.has(note.id)
      : showUnlinked || degrees.get(note.id) || note.id === currentNoteId,
  );
  const visible = new Set(notes.map((note) => note.id));

  const items: MapItem[] = notes.map((note) => ({
    kind: "note",
    id: note.id,
    note,
    degree: degrees.get(note.id) ?? 0,
    radius: getNodeRadius(degrees.get(note.id) ?? 0),
    colorIndex: note.folderId ? colors.get(note.folderId) ?? null : null,
  }));
  const links: MapLink[] = graph.links
    .filter((link) => visible.has(link.source) && visible.has(link.target))
    .map((link) => ({ kind: "mention", ...link }));

  if (showFolders) {
    // the folders of the notes shown, and the folders above them
    const counts = new Map<string, number>();
    for (const note of notes) {
      const seen = new Set<string>();
      for (
        let folder = note.folderId ? foldersById.get(note.folderId) : undefined;
        folder && !seen.has(folder.id);
        folder = folder.parentId ? foldersById.get(folder.parentId) : undefined
      ) {
        seen.add(folder.id);
        counts.set(folder.id, (counts.get(folder.id) ?? 0) + 1);
      }
    }
    for (const [folderId, noteCount] of counts) {
      const folder = foldersById.get(folderId)!;
      items.push({
        kind: "folder",
        id: folderItemId(folderId),
        folder,
        noteCount,
        radius: getFolderRadius(noteCount),
        colorIndex: colors.get(folderId) ?? null,
      });
      if (folder.parentId && counts.has(folder.parentId)) {
        links.push({
          kind: "folder",
          source: folderItemId(folderId),
          target: folderItemId(folder.parentId),
          mentions: 0,
          ambiguous: false,
          distance: 120,
          strength: 0.7,
        });
      }
    }
    for (const note of notes) {
      if (note.folderId && counts.has(note.folderId)) {
        links.push({
          kind: "folder",
          source: note.id,
          target: folderItemId(note.folderId),
          mentions: 0,
          ambiguous: false,
          distance: 75,
          strength: 0.5,
        });
      }
    }
  }
  return { items, links };
};
