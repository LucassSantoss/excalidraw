import { ExcalidrawAPIProvider } from "@excalidraw/excalidraw";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";

import { Provider, appJotaiStore } from "../app-jotai";
import { TopErrorBoundary } from "../components/TopErrorBoundary";
import { useHandleAppTheme } from "../useHandleAppTheme";

import "../index.scss";

import { NoteEditor } from "./NoteEditor";
import { noteLinkStore } from "./noteLinks";
import { notesApi } from "./notesApi";
import { NotesGallery } from "./NotesGallery";
import { QuickSearch } from "./QuickSearch";
import {
  isSearchShortcutEvent,
  SHORTCUT_RECORDER_ATTRIBUTE,
} from "./searchShortcut";

// the original excalidraw.com app, still used for `#json=` / `#room=` links
const ExcalidrawApp = lazy(() => import("../App"));

const NOTE_PARAM = "note";
const FOLDER_PARAM = "folder";

const getRouteFromURL = () => {
  const params = new URLSearchParams(window.location.search);
  return {
    noteId: params.get(NOTE_PARAM),
    folderId: params.get(FOLDER_PARAM),
  };
};

const isLegacyAppURL = () =>
  !!window.location.hash ||
  window.location.pathname === "/excalidraw-plus-export";

/** updates the given URL params (`null` removes one), keeping the others */
const navigate = (params: { note?: string | null; folder?: string | null }) => {
  const url = new URL(window.location.href);
  for (const [key, value] of [
    [NOTE_PARAM, params.note],
    [FOLDER_PARAM, params.folder],
  ] as const) {
    if (value) {
      url.searchParams.set(key, value);
    } else if (value === null) {
      url.searchParams.delete(key);
    }
  }
  window.history.pushState(null, "", url);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

// notes open within their folder, so closing them goes back to it
const openNote = (note: { id: string; folderId: string | null }) =>
  navigate({ note: note.id, folder: note.folderId });

const openFolder = (folderId: string | null) =>
  navigate({ note: null, folder: folderId });

export const NotesApp = () => {
  const [{ noteId, folderId }, setRoute] = useState(getRouteFromURL);

  useEffect(() => {
    const onPopState = () => setRoute(getRouteFromURL());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const openGallery = useCallback(() => navigate({ note: null }), []);

  // the notes that `@Note title` in a drawing can link to (see `noteLinks.ts`):
  // reloaded when moving between notes and when coming back to the app, in
  // case notes were created or renamed elsewhere
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      notesApi
        .list()
        .then((notes) => {
          if (!cancelled) {
            noteLinkStore.setNotes(notes);
          }
        })
        .catch((error) => console.error("Failed to load the notes", error));
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, [noteId, folderId]);

  // Cmd+O (macOS) / Ctrl+O, or the shortcut chosen in the settings: search
  // every note, from the gallery or a note. Captured before the editor, where
  // Cmd+O would open a file (and the chosen one may be an editor shortcut)
  // what the search starts with (`null`: closed)
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const openSearch = useCallback(
    (query?: unknown) => setSearchQuery(typeof query === "string" ? query : ""),
    [],
  );
  const { editorTheme } = useHandleAppTheme();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isSearchShortcutEvent(event) &&
        // recording a new shortcut in the settings
        !(event.target as Element | null)?.closest?.(
          `[${SHORTCUT_RECORDER_ATTRIBUTE}]`,
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setSearchQuery("");
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);

  if (!noteId && isLegacyAppURL()) {
    return (
      <Suspense fallback={null}>
        <ExcalidrawApp />
      </Suspense>
    );
  }

  return (
    <TopErrorBoundary>
      <Provider store={appJotaiStore}>
        {noteId ? (
          <ExcalidrawAPIProvider key={noteId}>
            <NoteEditor
              noteId={noteId}
              onClose={openGallery}
              onOpenNote={openNote}
              onOpenSearch={openSearch}
            />
          </ExcalidrawAPIProvider>
        ) : (
          <NotesGallery
            folderId={folderId}
            onOpenNote={openNote}
            onOpenFolder={openFolder}
            onOpenSearch={openSearch}
          />
        )}
        {searchQuery !== null && (
          <QuickSearch
            theme={editorTheme}
            initialQuery={searchQuery}
            onOpenNote={openNote}
            onClose={() => setSearchQuery(null)}
          />
        )}
      </Provider>
    </TopErrorBoundary>
  );
};
