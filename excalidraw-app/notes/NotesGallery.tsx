import {
  CloseIcon,
  DuplicateIcon,
  PlusIcon,
  TrashIcon,
  pencilIcon,
  searchIcon,
} from "@excalidraw/excalidraw/components/icons";
import clsx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useHandleAppTheme } from "../useHandleAppTheme";

import { HistoryButtons } from "./HistoryButtons";
import {
  calendarIcon,
  checkIcon,
  chevronRightIcon,
  folderIcon,
  folderPlusIcon,
  settingsIcon,
  starIcon,
} from "./icons";
import { foldersApi, notesApi } from "./notesApi";
import { usePromptDialog } from "./PromptDialog";
import { getDailyNoteTitle, toISODate } from "./dailyNotes";
import { formatShortcut, useSearchShortcut } from "./searchShortcut";
import { SettingsDialog } from "./SettingsDialog";
import { renderThumbnail } from "./thumbnail";

import "./NotesGallery.scss";

import type { Folder, NoteSummary } from "./notesApi";

const UNTITLED = "Sem título";

/** drag & drop payload type for moving notes between folders */
const NOTE_DRAG_TYPE = "application/x-excalidraw-note";
/** drop target key of the root ("Minhas notas") */
const ROOT_DROP_TARGET = "root";
/** minimum time between two refreshes triggered by returning to the gallery */
const REFRESH_ON_FOCUS_INTERVAL_MS = 1000;

const dateFormatter = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

const pluralizeNotes = (count: number) =>
  `${count} ${count === 1 ? "nota" : "notas"}`;

const isNoteDrag = (event: React.DragEvent) =>
  event.dataTransfer.types.includes(NOTE_DRAG_TYPE);

/** id (in the URL) of the folder listing the starred notes of every folder */
const FAVORITES_FOLDER_ID = "favoritas";

/** the daily notes folder only holds daily notes; dropping a note on
 * "Favoritas" stars it */
const canMoveNoteTo = (note: NoteSummary, folder: Folder | null) =>
  folder?.kind !== "daily" || note.isDaily;

const getFolderIcon = (folder: Folder) =>
  folder.kind === "daily"
    ? calendarIcon
    : folder.kind === "favorites"
    ? starIcon
    : folderIcon;

/** starred notes first; otherwise keeps the order (most recent first) */
const sortFavoritesFirst = (notes: NoteSummary[]) =>
  [...notes].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite));

/**
 * Renders, in the background and one at a time, the thumbnails notes need:
 * their scene changed without one, e.g. created through the API, or closed
 * before the editor could save it. Each version of a note is tried once.
 */
const useMissingThumbnails = (
  notes: NoteSummary[] | null,
  onRendered: (note: NoteSummary) => void,
) => {
  const triedRef = useRef(new Map<string, number>());
  const isRunningRef = useRef(false);
  // re-checks the notes once a run is over (they may have changed meanwhile)
  const [runs, setRuns] = useState(0);

  useEffect(() => {
    const queue = (notes ?? []).filter(
      (note) =>
        note.needsThumbnail && triedRef.current.get(note.id) !== note.updatedAt,
    );
    if (!queue.length || isRunningRef.current) {
      return;
    }
    isRunningRef.current = true;
    (async () => {
      for (const summary of queue) {
        triedRef.current.set(summary.id, summary.updatedAt);
        try {
          const note = await notesApi.get(summary.id);
          const thumbnail = await renderThumbnail(note);
          // refused if the note changed since: its next version is tried
          onRendered(
            await notesApi.saveThumbnail(note.id, thumbnail, note.updatedAt),
          );
        } catch (error) {
          console.error(
            `Failed to render the thumbnail of ${summary.id}`,
            error,
          );
        }
      }
      isRunningRef.current = false;
      setRuns((runs) => runs + 1);
    })();
  }, [notes, onRendered, runs]);
};

const NoteCard = ({
  note,
  folderName,
  isDragging,
  isSelected,
  isSelecting,
  onToggleSelected,
  onToggleFavorite,
  onOpen,
  onRename,
  onDuplicate,
  onDelete,
  onDragStart,
  onDragEnd,
}: {
  note: NoteSummary;
  /** shown when listing notes from several folders (search) */
  folderName?: string;
  isDragging: boolean;
  isSelected: boolean;
  /** some note is selected: clicking a card (de)selects it */
  isSelecting: boolean;
  /** shift-click selects the range from the last (de)selected note */
  onToggleSelected: (event: React.MouseEvent) => void;
  onToggleFavorite: () => void;
  onOpen: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) => (
  <li
    className={clsx("notes-gallery__card", {
      "notes-gallery__card--dragging": isDragging,
      "notes-gallery__card--selected": isSelected,
      "notes-gallery__card--selecting": isSelecting,
      "notes-gallery__card--favorite": note.isFavorite,
    })}
    draggable
    onDragStart={(event) => {
      event.dataTransfer.setData(NOTE_DRAG_TYPE, note.id);
      event.dataTransfer.effectAllowed = "move";
      onDragStart();
    }}
    onDragEnd={onDragEnd}
  >
    <button
      type="button"
      role="checkbox"
      aria-checked={isSelected}
      className="notes-gallery__select"
      onClick={onToggleSelected}
      title={isSelected ? "Desmarcar" : "Selecionar"}
      aria-label={`Selecionar ${note.title || UNTITLED}`}
    >
      {isSelected && checkIcon}
    </button>
    <button
      type="button"
      className="notes-gallery__favorite"
      aria-pressed={note.isFavorite}
      onClick={onToggleFavorite}
      title={note.isFavorite ? "Remover das favoritas" : "Favoritar"}
      aria-label={`Favoritar ${note.title || UNTITLED}`}
    >
      {starIcon}
    </button>
    <button
      type="button"
      className="notes-gallery__thumbnail"
      onClick={(event) => (isSelecting ? onToggleSelected(event) : onOpen())}
      aria-label={`${isSelecting ? "Selecionar" : "Abrir"} ${
        note.title || UNTITLED
      }`}
    >
      {note.hasThumbnail ? (
        <img
          src={notesApi.thumbnailURL(note)}
          alt=""
          loading="lazy"
          draggable={false}
        />
      ) : (
        <span>{note.needsThumbnail ? "Gerando miniatura…" : "Nota vazia"}</span>
      )}
    </button>
    <div className="notes-gallery__info">
      <div className="notes-gallery__meta">
        <span
          className={clsx("notes-gallery__title", {
            "notes-gallery__title--untitled": !note.title,
          })}
          title={note.title || UNTITLED}
        >
          {note.title || UNTITLED}
        </span>
        <span className="notes-gallery__date">
          {folderName && (
            <span className="notes-gallery__folder-tag">
              {folderIcon}
              {folderName}
            </span>
          )}
          {dateFormatter.format(note.updatedAt)}
        </span>
      </div>
      <div className="notes-gallery__actions">
        <button type="button" title="Renomear" onClick={onRename}>
          {pencilIcon}
        </button>
        <button type="button" title="Duplicar" onClick={onDuplicate}>
          {DuplicateIcon}
        </button>
        <button
          type="button"
          title="Excluir"
          className="notes-gallery__delete"
          onClick={onDelete}
        >
          {TrashIcon}
        </button>
      </div>
    </div>
  </li>
);

export const NotesGallery = ({
  folderId,
  onOpenNote,
  onOpenFolder,
  onOpenSearch,
}: {
  /** folder being browsed (`null`: root) */
  folderId: string | null;
  onOpenNote: (note: NoteSummary) => void;
  onOpenFolder: (folderId: string | null) => void;
  /** opens the search across every note (`QuickSearch`) */
  onOpenSearch: () => void;
}) => {
  const { editorTheme } = useHandleAppTheme();
  const searchShortcut = useSearchShortcut();
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [draggedNoteId, setDraggedNoteId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // anchor of shift-click range selections
  const [lastToggledId, setLastToggledId] = useState<string | null>(null);
  const { prompt, confirm, dialog } = usePromptDialog();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const refresh = useCallback(
    () =>
      Promise.all([notesApi.list(), foldersApi.list()])
        .then(([notes, folders]) => {
          setNotes(notes);
          setFolders(folders);
          setError(null);
        })
        .catch((error) => setError(error.message)),
    [],
  );

  useEffect(() => {
    refresh();
  }, [refresh]);

  useMissingThumbnails(
    notes,
    useCallback(
      (rendered: NoteSummary) =>
        setNotes(
          (notes) =>
            notes?.map((note) => (note.id === rendered.id ? rendered : note)) ??
            null,
        ),
      [],
    ),
  );

  // notes may change elsewhere (the API, another window): refresh when the
  // gallery comes back into view. `focus` and `visibilitychange` often fire
  // together, so one refresh at a time, at most once a second
  useEffect(() => {
    let inFlight = false;
    let lastRefresh = Date.now();
    const refreshOnReturn = () => {
      if (
        document.visibilityState !== "visible" ||
        inFlight ||
        Date.now() - lastRefresh < REFRESH_ON_FOCUS_INTERVAL_MS
      ) {
        return;
      }
      inFlight = true;
      lastRefresh = Date.now();
      refresh().finally(() => {
        inFlight = false;
      });
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [refresh]);

  const favoritesFolder = useMemo<Folder>(
    () => ({
      id: FAVORITES_FOLDER_ID,
      name: "Favoritas",
      kind: "favorites",
      createdAt: 0,
      noteCount: notes?.filter((note) => note.isFavorite).length ?? 0,
    }),
    [notes],
  );

  // the folders shown: "Favoritas" and "Notas Diárias" only while they hold
  // notes (they come back with the first favorite or daily note)
  const galleryFolders = useMemo(
    () => [
      ...(favoritesFolder.noteCount ? [favoritesFolder] : []),
      ...folders.filter(
        (folder) => folder.kind !== "daily" || folder.noteCount,
      ),
    ],
    [favoritesFolder, folders],
  );

  // a folder that no longer exists (e.g. deleted) falls back to the root. An
  // app-managed folder left empty stays open until leaving it
  const currentFolder =
    folderId === FAVORITES_FOLDER_ID
      ? favoritesFolder
      : folders.find((folder) => folder.id === folderId);
  const currentFolderId = currentFolder?.id ?? null;
  const isFavoritesView = currentFolder?.kind === "favorites";

  // the selection belongs to the folder being browsed
  useEffect(() => {
    setSelectedIds(new Set());
    setLastToggledId(null);
  }, [currentFolderId]);

  useEffect(() => {
    document.title = `${
      currentFolder?.name ?? "Minhas notas"
    } — Excalidraw Notes`;
  }, [currentFolder?.name]);

  const run = (action: () => Promise<unknown>) =>
    action()
      .then(refresh)
      .catch((error) => setError(error.message));

  const createNote = () =>
    notesApi
      .create("", currentFolderId)
      .then(onOpenNote)
      .catch((error) => setError(error.message));

  const openDailyNote = () => {
    const today = new Date();
    notesApi
      .daily(toISODate(today), getDailyNoteTitle(today))
      .then(onOpenNote)
      .catch((error) => setError(error.message));
  };

  const renameNote = async (note: NoteSummary) => {
    const title = await prompt({
      title: "Renomear nota",
      confirmLabel: "Renomear",
      defaultValue: note.title,
      placeholder: UNTITLED,
    });
    if (title !== null && title !== note.title) {
      run(() => notesApi.update(note.id, { title }));
    }
  };

  const deleteNote = async (note: NoteSummary) => {
    const confirmed = await confirm({
      title: `Excluir "${note.title || UNTITLED}"?`,
      message: "Essa ação não pode ser desfeita.",
      confirmLabel: "Excluir",
      danger: true,
    });
    if (confirmed) {
      run(() => notesApi.remove(note.id));
    }
  };

  const moveNote = (noteId: string, targetFolderId: string | null) => {
    const note = notes?.find((note) => note.id === noteId);
    if (note && targetFolderId === FAVORITES_FOLDER_ID) {
      if (!note.isFavorite) {
        setFavorite(note, true);
      }
      return;
    }
    // in "Favoritas", taking a note out (to "Minhas notas") unstars it: it
    // stays in its own folder
    if (note && isFavoritesView && targetFolderId === null) {
      setFavorite(note, false);
      return;
    }
    const targetFolder =
      folders.find((folder) => folder.id === targetFolderId) ?? null;
    if (
      !note ||
      note.folderId === targetFolderId ||
      !canMoveNoteTo(note, targetFolder)
    ) {
      return;
    }
    // optimistic, so the card leaves the current view right away
    setNotes(
      (notes) =>
        notes?.map((note) =>
          note.id === noteId ? { ...note, folderId: targetFolderId } : note,
        ) ?? null,
    );
    run(() => notesApi.move(noteId, targetFolderId));
  };

  const setFavorite = (note: NoteSummary, isFavorite: boolean) => {
    // optimistic, so the star and the order change right away
    setNotes(
      (notes) =>
        notes?.map((current) =>
          current.id === note.id ? { ...current, isFavorite } : current,
        ) ?? null,
    );
    run(() => notesApi.setFavorite(note.id, isFavorite));
  };

  const createFolder = async () => {
    const name = await prompt({
      title: "Nova pasta",
      confirmLabel: "Criar pasta",
      placeholder: "Nome da pasta",
    });
    if (name) {
      run(() => foldersApi.create(name));
    }
  };

  const renameFolder = async (folder: Folder) => {
    const name = await prompt({
      title: "Renomear pasta",
      confirmLabel: "Renomear",
      defaultValue: folder.name,
      placeholder: "Nome da pasta",
    });
    if (name && name !== folder.name) {
      run(() => foldersApi.rename(folder.id, name));
    }
  };

  const deleteFolder = async (folder: Folder) => {
    const confirmed = await confirm({
      title: `Excluir a pasta "${folder.name}"?`,
      message: folder.noteCount
        ? `${pluralizeNotes(folder.noteCount)} dentro dela ${
            folder.noteCount === 1 ? "volta" : "voltam"
          } para "Minhas notas". Nenhuma nota é apagada.`
        : "A pasta está vazia.",
      confirmLabel: "Excluir pasta",
      danger: true,
    });
    if (confirmed) {
      if (folder.id === currentFolderId) {
        onOpenFolder(null);
      }
      run(() => foldersApi.remove(folder.id));
    }
  };

  /** props making an element a drop target for moving notes into a folder */
  const draggedNote = notes?.find((note) => note.id === draggedNoteId);

  /** whether the note being dragged can't be dropped into `folder` */
  const isDropDisabled = (folder: Folder | null) =>
    !!draggedNote && !canMoveNoteTo(draggedNote, folder);

  const dropTargetProps = (targetFolderId: string | null) => {
    const key = targetFolderId ?? ROOT_DROP_TARGET;
    const targetFolder =
      galleryFolders.find((folder) => folder.id === targetFolderId) ?? null;
    return {
      onDragOver: (event: React.DragEvent) => {
        // not accepting the drop shows the "not allowed" cursor
        if (isNoteDrag(event) && !isDropDisabled(targetFolder)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget(key);
        }
      },
      onDragLeave: (event: React.DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDropTarget((current) => (current === key ? null : current));
        }
      },
      onDrop: (event: React.DragEvent) => {
        event.preventDefault();
        setDropTarget(null);
        // the dragged card may leave the view before its `dragend` fires
        setDraggedNoteId(null);
        const noteId = event.dataTransfer.getData(NOTE_DRAG_TYPE);
        if (noteId) {
          moveNote(noteId, targetFolderId);
        }
      },
    };
  };

  const normalizedQuery = query.trim().toLowerCase();
  const isSearching = !!normalizedQuery;

  const folderNames = useMemo(
    () => new Map(folders.map((folder) => [folder.id, folder.name])),
    [folders],
  );

  const visibleNotes = useMemo(
    () =>
      sortFavoritesFirst(
        (notes ?? []).filter((note) =>
          isSearching
            ? // search looks into every folder
              (note.title || UNTITLED).toLowerCase().includes(normalizedQuery)
            : isFavoritesView
            ? note.isFavorite
            : note.folderId === currentFolderId,
        ),
      ),
    [notes, isSearching, normalizedQuery, isFavoritesView, currentFolderId],
  );

  // only the notes on screen count as selected (e.g. while searching)
  const selectedNotes = visibleNotes.filter((note) => selectedIds.has(note.id));
  const isSelecting = !!selectedNotes.length;
  const areAllSelected = selectedNotes.length === visibleNotes.length;

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setLastToggledId(null);
  }, []);

  const toggleSelected = (note: NoteSummary, event: React.MouseEvent) => {
    const select = !selectedIds.has(note.id);
    const anchorIndex = visibleNotes.findIndex(
      (visibleNote) => visibleNote.id === lastToggledId,
    );
    const index = visibleNotes.indexOf(note);
    // shift-click: the whole range from the anchor takes the clicked
    // note's new state
    const range =
      event.shiftKey && anchorIndex !== -1
        ? visibleNotes.slice(
            Math.min(anchorIndex, index),
            Math.max(anchorIndex, index) + 1,
          )
        : [note];
    setSelectedIds((selectedIds) => {
      const next = new Set(selectedIds);
      range.forEach((note) =>
        select ? next.add(note.id) : next.delete(note.id),
      );
      return next;
    });
    setLastToggledId(note.id);
  };

  const toggleAllSelected = () =>
    areAllSelected
      ? clearSelection()
      : setSelectedIds(new Set(visibleNotes.map((note) => note.id)));

  const deleteSelectedNotes = async () => {
    const ids = selectedNotes.map((note) => note.id);
    const confirmed = await confirm({
      title:
        ids.length === 1
          ? `Excluir "${selectedNotes[0].title || UNTITLED}"?`
          : `Excluir ${pluralizeNotes(ids.length)}?`,
      message: "Essa ação não pode ser desfeita.",
      confirmLabel: ids.length === 1 ? "Excluir" : "Excluir todas",
      danger: true,
    });
    if (confirmed) {
      clearSelection();
      run(() => notesApi.removeMany(ids));
    }
  };

  // Escape clears the selection (unless a dialog is open: it closes it)
  useEffect(() => {
    if (!isSelecting || dialog || isSettingsOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearSelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSelecting, dialog, isSettingsOpen, clearSelection]);

  const showFolders = !isSearching && !currentFolder && !!galleryFolders.length;
  const isEmpty = notes && !notes.length && !galleryFolders.length;

  return (
    <div
      className={clsx("notes-gallery", {
        "notes-gallery--dark": editorTheme === "dark",
        "notes-gallery--dragging": !!draggedNoteId,
        "notes-gallery--selecting": isSelecting,
      })}
    >
      <header className="notes-gallery__header">
        <div className="notes-gallery__history">
          <HistoryButtons className="notes-gallery__secondary" />
        </div>
        {currentFolder ? (
          <nav className="notes-gallery__breadcrumb" aria-label="Pastas">
            <button
              type="button"
              className={clsx("notes-gallery__crumb", {
                "notes-gallery__crumb--drop-target":
                  dropTarget === ROOT_DROP_TARGET,
              })}
              onClick={() => onOpenFolder(null)}
              title={
                isFavoritesView
                  ? "Voltar para Minhas notas (solte uma nota aqui para tirá-la das favoritas)"
                  : "Voltar para Minhas notas (solte uma nota aqui para tirá-la da pasta)"
              }
              {...dropTargetProps(null)}
            >
              Minhas notas
            </button>
            {chevronRightIcon}
            <h1
              className={clsx({
                "notes-gallery__favorites-title": isFavoritesView,
              })}
            >
              {getFolderIcon(currentFolder)}
              {currentFolder.name}
            </h1>
            {!currentFolder.kind && (
              <div className="notes-gallery__actions">
                <button
                  type="button"
                  title="Renomear pasta"
                  onClick={() => renameFolder(currentFolder)}
                >
                  {pencilIcon}
                </button>
                <button
                  type="button"
                  title="Excluir pasta"
                  className="notes-gallery__delete"
                  onClick={() => deleteFolder(currentFolder)}
                >
                  {TrashIcon}
                </button>
              </div>
            )}
          </nav>
        ) : (
          <h1>Minhas notas</h1>
        )}
        <label className="notes-gallery__search">
          {searchIcon}
          <input
            type="search"
            placeholder="Buscar notas"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className="notes-gallery__quick-search"
            onClick={onOpenSearch}
            title="Buscar em todas as notas, pelo título ou pelo conteúdo"
          >
            <kbd>{formatShortcut(searchShortcut)}</kbd>
            {/* touch screens: no keyboard to hint at */}
            <span>Buscar em tudo</span>
          </button>
        </label>
        <button
          type="button"
          className="notes-gallery__secondary"
          onClick={openDailyNote}
          title='Abre a nota de hoje na pasta "Notas Diárias", criando-a se ainda não existir'
        >
          {calendarIcon}
          Nota de hoje
        </button>
        {!currentFolder && (
          <button
            type="button"
            className="notes-gallery__secondary"
            onClick={createFolder}
          >
            {folderPlusIcon}
            Nova pasta
          </button>
        )}
        {!currentFolder?.kind && (
          <button
            type="button"
            className="notes-gallery__create"
            onClick={createNote}
          >
            {PlusIcon}
            Nova nota
          </button>
        )}
        <button
          type="button"
          className="notes-gallery__secondary notes-gallery__settings"
          onClick={() => setIsSettingsOpen(true)}
          title="Configurações (atalhos, backup das notas)"
          aria-label="Configurações"
        >
          {settingsIcon}
        </button>
      </header>

      {error && <p className="notes-gallery__error">{error}</p>}

      {isEmpty && (
        <div className="notes-gallery__empty">
          <p>Nenhuma nota ainda.</p>
          <button
            type="button"
            className="notes-gallery__create"
            onClick={createNote}
          >
            {PlusIcon}
            Criar a primeira nota
          </button>
        </div>
      )}

      {showFolders && (
        <section>
          <h2 className="notes-gallery__section-title">Pastas</h2>
          <ul className="notes-gallery__folders">
            {galleryFolders.map((folder) => (
              <li
                key={folder.id}
                className={clsx("notes-gallery__folder", {
                  "notes-gallery__folder--drop-target":
                    dropTarget === folder.id,
                  "notes-gallery__folder--drop-disabled":
                    isDropDisabled(folder),
                })}
                title={
                  isDropDisabled(folder)
                    ? 'Só notas criadas por "Nota de hoje" ficam nesta pasta'
                    : folder.kind === "favorites"
                    ? "As notas marcadas com a estrela, de todas as pastas (solte uma nota aqui para favoritá-la)"
                    : undefined
                }
                {...dropTargetProps(folder.id)}
              >
                <button
                  type="button"
                  className="notes-gallery__folder-open"
                  onClick={() => onOpenFolder(folder.id)}
                  aria-label={`Abrir pasta ${folder.name}`}
                >
                  <span
                    className={clsx("notes-gallery__folder-icon", {
                      "notes-gallery__folder-icon--favorites":
                        folder.kind === "favorites",
                    })}
                  >
                    {getFolderIcon(folder)}
                  </span>
                  <span className="notes-gallery__meta">
                    <span className="notes-gallery__title" title={folder.name}>
                      {folder.name}
                    </span>
                    <span className="notes-gallery__date">
                      {pluralizeNotes(folder.noteCount)}
                    </span>
                  </span>
                </button>
                {!folder.kind && (
                  <div className="notes-gallery__actions">
                    <button
                      type="button"
                      title="Renomear pasta"
                      onClick={() => renameFolder(folder)}
                    >
                      {pencilIcon}
                    </button>
                    <button
                      type="button"
                      title="Excluir pasta"
                      className="notes-gallery__delete"
                      onClick={() => deleteFolder(folder)}
                    >
                      {TrashIcon}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {!!visibleNotes.length && (
            <h2 className="notes-gallery__section-title">Notas</h2>
          )}
        </section>
      )}

      {isSearching && !visibleNotes.length && (
        <p className="notes-gallery__empty">
          Nenhuma nota encontrada para "{query}".
        </p>
      )}

      {!isSearching && currentFolder && notes && !visibleNotes.length && (
        <p className="notes-gallery__empty">
          {currentFolder.kind === "daily"
            ? 'Use "Nota de hoje" para criar a nota do dia.'
            : currentFolder.kind === "favorites"
            ? "Nenhuma nota favorita. Marque a estrela de uma nota para encontrá-la aqui."
            : 'Pasta vazia. Crie uma nota aqui ou, em "Minhas notas", arraste notas até esta pasta.'}
        </p>
      )}

      <ul className="notes-gallery__grid">
        {visibleNotes.map((note) => (
          <NoteCard
            key={note.id}
            note={note}
            folderName={
              (isSearching || isFavoritesView) && note.folderId
                ? folderNames.get(note.folderId)
                : undefined
            }
            isDragging={draggedNoteId === note.id}
            isSelected={selectedIds.has(note.id)}
            isSelecting={isSelecting}
            onToggleSelected={(event) => toggleSelected(note, event)}
            onToggleFavorite={() => setFavorite(note, !note.isFavorite)}
            onOpen={() => onOpenNote(note)}
            onRename={() => renameNote(note)}
            onDuplicate={() => run(() => notesApi.duplicate(note.id))}
            onDelete={() => deleteNote(note)}
            onDragStart={() => setDraggedNoteId(note.id)}
            onDragEnd={() => {
              setDraggedNoteId(null);
              setDropTarget(null);
            }}
          />
        ))}
      </ul>

      {isSelecting && (
        <div
          className="notes-gallery__selection-bar"
          role="toolbar"
          aria-label="Notas selecionadas"
        >
          <span className="notes-gallery__selection-count">
            {selectedNotes.length === 1
              ? "1 nota selecionada"
              : `${selectedNotes.length} notas selecionadas`}
          </span>
          <button
            type="button"
            className="notes-gallery__selection-button"
            onClick={toggleAllSelected}
          >
            {areAllSelected ? "Desmarcar todas" : "Selecionar todas"}
          </button>
          <button
            type="button"
            className="notes-gallery__selection-button notes-gallery__selection-button--danger"
            onClick={deleteSelectedNotes}
          >
            {TrashIcon}
            Excluir
          </button>
          <button
            type="button"
            className="notes-gallery__selection-close"
            onClick={clearSelection}
            title="Cancelar seleção (Esc)"
            aria-label="Cancelar seleção"
          >
            {CloseIcon}
          </button>
        </div>
      )}

      {dialog}
      {isSettingsOpen && (
        <SettingsDialog
          onClose={() => setIsSettingsOpen(false)}
          onImported={() => {
            clearSelection();
            refresh();
          }}
        />
      )}
    </div>
  );
};
