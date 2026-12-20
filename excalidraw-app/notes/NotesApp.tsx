import { ExcalidrawAPIProvider } from "@excalidraw/excalidraw";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";

import { Provider, appJotaiStore } from "../app-jotai";
import { TopErrorBoundary } from "../components/TopErrorBoundary";
import { useHandleAppTheme } from "../useHandleAppTheme";

import "../index.scss";

import {
  getNavigationActionForKey,
  getNavigationActionForMouseButton,
  getSideMouseButtonFromApp,
  isSideMouseButton,
  listenToSideMouseButtonsFromApp,
  SIDE_MOUSE_BUTTON_EVENT,
} from "./navigationShortcuts";
import { NoteEditor } from "./NoteEditor";
import {
  goBackOrForward,
  goInNoteHistory,
  initNoteHistory,
  onNoteHistoryPopState,
  pushNoteHistory,
  replaceNoteHistory,
} from "./noteHistory";
import { noteLinkStore } from "./noteLinks";
import { notesApi } from "./notesApi";
import { NotesGallery } from "./NotesGallery";
import { QuickSearch } from "./QuickSearch";
import {
  isRecordingShortcut,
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
  pushNoteHistory(url);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

/**
 * Whether a note still exists, going back or forward to it: it may have been
 * deleted since (here or in another window), so the notes are read again
 */
const noteExists = async (noteId: string) => {
  try {
    const notes = await notesApi.list();
    noteLinkStore.setNotes(notes);
    return notes.some((note) => note.id === noteId);
  } catch {
    // can't tell: the editor says if it can't open it
    return true;
  }
};

const isEditable = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  return (
    !!element &&
    (element.isContentEditable ||
      element.tagName === "TEXTAREA" ||
      (element.tagName === "INPUT" &&
        !["button", "checkbox", "radio", "submit"].includes(
          (element as HTMLInputElement).type,
        )))
  );
};

/** a dialog (renaming, confirming, the settings…) waits for an answer */
const isDialogOpen = () => !!document.querySelector("dialog[open]");

/**
 * The mouse's side buttons (or the keys chosen in the settings) go back and
 * forward. Captured before the editor, which would otherwise take the side
 * buttons for a click on the canvas.
 */
const useBackAndForwardShortcuts = () => {
  useEffect(() => {
    const onMouse = (event: MouseEvent) => {
      if (isRecordingShortcut()) {
        return;
      }
      if (!isSideMouseButton(event.button)) {
        return;
      }
      if (!event.type.startsWith("pointer")) {
        // the browser's own back/forward, even when the side buttons don't
        // go back and forward anymore (other keys were chosen). Not on the
        // pointer events: that would stop the mouse events, `mouseup` too
        event.preventDefault();
      }
      const action = getNavigationActionForMouseButton(event.button);
      if (!action) {
        return;
      }
      // the editor's pointer handling
      event.stopPropagation();
      if (event.type === "mouseup" && !isDialogOpen()) {
        goBackOrForward(action);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isRecordingShortcut() || isEditable(event.target) || isDialogOpen()) {
        return;
      }
      const action = getNavigationActionForKey(event);
      if (action) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) {
          goBackOrForward(action);
        }
      }
    };
    // a side button that a mouse app turned into a swipe (macOS app)
    const onSideButtonFromApp = (event: Event) => {
      const button = getSideMouseButtonFromApp(event);
      if (button === null || isRecordingShortcut() || isDialogOpen()) {
        return;
      }
      const action = getNavigationActionForMouseButton(button);
      if (action) {
        goBackOrForward(action);
      }
    };
    const stopListeningToApp = listenToSideMouseButtonsFromApp();
    window.addEventListener(SIDE_MOUSE_BUTTON_EVENT, onSideButtonFromApp);
    const mouseEvents = [
      "pointerdown",
      "mousedown",
      "pointerup",
      "mouseup",
      "auxclick",
    ] as const;
    for (const type of mouseEvents) {
      window.addEventListener(type, onMouse, { capture: true });
    }
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      for (const type of mouseEvents) {
        window.removeEventListener(type, onMouse, { capture: true });
      }
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener(SIDE_MOUSE_BUTTON_EVENT, onSideButtonFromApp);
      stopListeningToApp();
    };
  }, []);
};

// a note opens over the gallery's view it was opened from (the folder being
// browsed stays in the URL), so closing it goes back there: "Nota de hoje"
// opened from "Minhas notas" goes back to "Minhas notas", not to "Notas
// Diárias"
const openNote = (note: { id: string }) => navigate({ note: note.id });

const openFolder = (folderId: string | null) =>
  navigate({ note: null, folder: folderId });

export const NotesApp = () => {
  const [{ noteId, folderId }, setRoute] = useState(() => {
    initNoteHistory();
    return getRouteFromURL();
  });
  // what the search starts with (`null`: closed)
  const [searchQuery, setSearchQuery] = useState<string | null>(null);

  useEffect(() => {
    let latest = 0;
    const onPopState = async () => {
      const direction = onNoteHistoryPopState();
      const route = getRouteFromURL();
      const current = ++latest;
      if (direction !== 0) {
        // went back or forward: the search was about the previous place
        setSearchQuery(null);
        if (route.noteId && !(await noteExists(route.noteId))) {
          if (current !== latest) {
            return;
          }
          // the note was deleted since: skips it, or shows the gallery
          if (!(await goInNoteHistory(direction))) {
            const url = new URL(window.location.href);
            url.search = "";
            replaceNoteHistory(url);
            setRoute({ noteId: null, folderId: null });
          }
          return;
        }
        if (current !== latest) {
          return;
        }
      }
      setRoute(route);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useBackAndForwardShortcuts();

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
        !isRecordingShortcut() &&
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
            folderId={folderId}
            onOpenNote={openNote}
            onOpenFolder={openFolder}
            onClose={() => setSearchQuery(null)}
          />
        )}
      </Provider>
    </TopErrorBoundary>
  );
};
