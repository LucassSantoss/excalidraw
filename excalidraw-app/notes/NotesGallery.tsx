import {
  CloseIcon,
  DuplicateIcon,
  PlusIcon,
  TrashIcon,
  pencilIcon,
  searchIcon,
} from "@excalidraw/excalidraw/components/icons";
import clsx from "clsx";
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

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

const dayFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
});

/** how close (px) a dragged note starts opening a folder */
const FOLDER_OPEN_RADIUS = 190;
/** notes peeking out of a folder card */
const FOLDER_PAPERS = 3;

const prefersReducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** distance from a point to a rectangle (0 inside it) */
const distanceToRect = (rect: DOMRect, x: number, y: number) =>
  Math.hypot(
    Math.max(rect.left - x, 0, x - rect.right),
    Math.max(rect.top - y, 0, y - rect.bottom),
  );

// the browser's drag image is replaced by `DragGhost`, which follows the
// pointer: an empty image hides it. It has to be loaded before the drag
// starts (else the browser shows the whole card), so the gallery loads it
// when it opens
let emptyDragImage: HTMLImageElement | null = null;
const getEmptyDragImage = () => {
  if (!emptyDragImage) {
    emptyDragImage = new Image(1, 1);
    emptyDragImage.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  }
  return emptyDragImage;
};

// an element the browser can snapshot right away, in case the image is
// somehow not loaded yet: it renders nothing
let emptyDragElement: HTMLElement | null = null;
const getEmptyDragElement = () => {
  if (!emptyDragElement || !emptyDragElement.isConnected) {
    emptyDragElement = document.createElement("div");
    emptyDragElement.setAttribute("aria-hidden", "true");
    emptyDragElement.style.cssText =
      "position:fixed;top:0;left:-10px;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.append(emptyDragElement);
  }
  return emptyDragElement;
};

const hideDragImage = (dataTransfer: DataTransfer) => {
  if (!dataTransfer.setDragImage) {
    return;
  }
  const image = getEmptyDragImage();
  dataTransfer.setDragImage(
    image.complete && image.naturalWidth ? image : getEmptyDragElement(),
    0,
    0,
  );
};

const pluralizeNotes = (count: number) =>
  `${count} ${count === 1 ? "nota" : "notas"}`;

const isNoteDrag = (event: React.DragEvent) =>
  event.dataTransfer.types.includes(NOTE_DRAG_TYPE);

/** id (in the URL) of the folder listing the starred notes of every folder */
const FAVORITES_FOLDER_ID = "favoritas";

/** the daily notes folder only holds daily notes; dropping a note on
 * "Favoritas" stars it (so a starred note has nothing to do there) */
const canMoveNoteTo = (note: NoteSummary, folder: Folder | null) =>
  folder?.kind === "daily"
    ? note.isDaily
    : folder?.kind !== "favorites" || !note.isFavorite;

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
  isLeaving,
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
  /** dropped into a folder: fading out before it leaves the grid */
  isLeaving: boolean;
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
  onDragStart: (event: React.DragEvent) => void;
  onDragEnd: (event: React.DragEvent) => void;
}) => (
  <li
    data-note-id={note.id}
    className={clsx("notes-gallery__card", {
      "notes-gallery__card--dragging": isDragging,
      "notes-gallery__card--leaving": isLeaving,
      "notes-gallery__card--selected": isSelected,
      "notes-gallery__card--selecting": isSelecting,
      "notes-gallery__card--favorite": note.isFavorite,
    })}
    draggable
    onDragStart={(event) => {
      event.dataTransfer.setData(NOTE_DRAG_TYPE, note.id);
      event.dataTransfer.effectAllowed = "move";
      hideDragImage(event.dataTransfer);
      onDragStart(event);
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

/**
 * A folder: a back panel with a tab, the last notes peeking out and a glass
 * pocket in front. A note dragged nearby makes it open (`--p`, 0..1, set
 * while dragging), over it it opens fully (`--t`), and a drop closes it with
 * a bounce.
 */
const FolderCard = forwardRef<
  HTMLLIElement,
  {
    folder: Folder;
    papers: NoteSummary[];
    count: number;
    /** the note arriving after a drop, falling into place */
    arrivedNoteId: string | null;
    /** the note flying into the pocket, shown once it arrives */
    landingNoteId: string | null;
    isDropTarget: boolean;
    isDropDisabled: boolean;
    /** a note was dropped: held open while it goes in */
    isLanding: boolean;
    /** closing after a drop */
    isClosing: boolean;
    title?: string;
    dropProps: React.HTMLAttributes<HTMLLIElement>;
    onOpen: () => void;
    onRename: () => void;
    onDelete: () => void;
  }
>(
  (
    {
      folder,
      papers,
      count,
      arrivedNoteId,
      landingNoteId,
      isDropTarget,
      isDropDisabled,
      isLanding,
      isClosing,
      title,
      dropProps,
      onOpen,
      onRename,
      onDelete,
    },
    ref,
  ) => (
    <li
      ref={ref}
      data-folder-id={folder.id}
      className={clsx("notes-gallery__folder", {
        "notes-gallery__folder--drop-target": isDropTarget || isLanding,
        "notes-gallery__folder--landing": isLanding,
        "notes-gallery__folder--closing": isClosing,
        "notes-gallery__folder--drop-disabled": isDropDisabled,
      })}
      title={title}
      {...dropProps}
    >
      <button
        type="button"
        className="notes-gallery__folder-open"
        onClick={onOpen}
        aria-label={`Abrir pasta ${folder.name}`}
      >
        <span className="notes-gallery__folder-art" aria-hidden>
          <span className="notes-gallery__folder-back" />
          <span className="notes-gallery__folder-papers">
            {papers.map((note, index) => (
              <span
                key={note.id}
                data-index={index}
                className={clsx("notes-gallery__folder-paper", {
                  "notes-gallery__folder-paper--arrived":
                    note.id === arrivedNoteId,
                  "notes-gallery__folder-paper--landing":
                    note.id === landingNoteId,
                })}
              >
                {note.hasThumbnail && (
                  <img
                    src={notesApi.thumbnailURL(note)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                )}
              </span>
            ))}
          </span>
          <span className="notes-gallery__folder-pocket">
            {folder.kind && (
              <span
                className={clsx(
                  "notes-gallery__folder-badge",
                  `notes-gallery__folder-badge--${folder.kind}`,
                )}
              >
                {getFolderIcon(folder)}
              </span>
            )}
          </span>
        </span>
        <span className="notes-gallery__folder-name" title={folder.name}>
          {folder.name}
        </span>
        <span className="notes-gallery__folder-count">
          {/* a new number rolls in after a drop */}
          <span key={count}>{count ? pluralizeNotes(count) : "Vazia"}</span>
        </span>
      </button>
      {!folder.kind && (
        <div className="notes-gallery__actions notes-gallery__folder-actions">
          <button type="button" title="Renomear pasta" onClick={onRename}>
            {pencilIcon}
          </button>
          <button
            type="button"
            title="Excluir pasta"
            className="notes-gallery__delete"
            onClick={onDelete}
          >
            {TrashIcon}
          </button>
        </div>
      )}
    </li>
  ),
);

/** the note being dragged, as a glass pill following the pointer */
const DragGhost = forwardRef<
  HTMLDivElement,
  {
    note: NoteSummary;
    folderName: string;
    hint: { text: string; refused?: boolean } | null;
  }
>(({ note, folderName, hint }, ref) => (
  <div
    ref={ref}
    className={clsx("notes-gallery__ghost", {
      "notes-gallery__ghost--on-target": hint && !hint.refused,
      "notes-gallery__ghost--refused": hint?.refused,
    })}
    aria-hidden
  >
    <span className="notes-gallery__ghost-thumbnail">
      {note.hasThumbnail && (
        <img src={notesApi.thumbnailURL(note)} alt="" draggable={false} />
      )}
    </span>
    <span className="notes-gallery__ghost-meta">
      <span className="notes-gallery__ghost-title">
        {note.title || UNTITLED}
      </span>
      <span className="notes-gallery__ghost-folder">
        {folderName} · {dayFormatter.format(note.updatedAt)}
      </span>
    </span>
    <span className="notes-gallery__ghost-hint">{hint?.text}</span>
  </div>
));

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
  // the header gets a hairline once the notes scroll under it
  const [isScrolled, setIsScrolled] = useState(false);

  // dragging a note: the pill following the pointer, the folder under it
  const ghostRef = useRef<HTMLDivElement>(null);
  const [ghostNoteId, setGhostNoteId] = useState<string | null>(null);
  const pointerRef = useRef({ x: 0, y: 0 });
  const folderElementsRef = useRef(new Map<string, HTMLLIElement>());
  const [hoveredFolder, setHoveredFolder] = useState<{
    id: string;
    canDrop: boolean;
  } | null>(null);
  const hoveredFolderRef = useRef<typeof hoveredFolder>(null);
  // dropping into a folder: the pill goes into the pocket, the folder closes
  const [landing, setLanding] = useState<{
    folderId: string;
    noteId: string;
  } | null>(null);
  const [closingFolderId, setClosingFolderId] = useState<string | null>(null);
  const [arrived, setArrived] = useState<{
    folderId: string;
    noteId: string;
  } | null>(null);
  // the notes dropped into each folder since the gallery opened stay in
  // front of its stack (moving a note doesn't change its date)
  const [droppedInto, setDroppedInto] = useState<ReadonlyMap<string, string[]>>(
    () => new Map(),
  );
  // grid positions before a card leaves, to slide the others into place
  const gridRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const gridRef = useRef<HTMLUListElement>(null);
  const timeoutsRef = useRef<number[]>([]);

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

  // loaded before the first drag
  useEffect(() => {
    getEmptyDragImage();
  }, []);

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
  const ghostNote = notes?.find((note) => note.id === ghostNoteId);

  const later = (callback: () => void, ms: number) => {
    timeoutsRef.current.push(window.setTimeout(callback, ms));
  };

  useEffect(() => {
    const timeouts = timeoutsRef.current;
    return () => timeouts.forEach((timeout) => clearTimeout(timeout));
  }, []);

  const placeGhost = (x: number, y: number, rotation = 0, scale = 1) => {
    if (ghostRef.current) {
      ghostRef.current.style.transform = `translate(${x - 26}px, ${
        y - 24
      }px) rotate(${rotation}deg) scale(${scale})`;
    }
  };

  const resetFolderProximity = () =>
    folderElementsRef.current.forEach((element) => {
      element.style.removeProperty("--p");
      element.style.removeProperty("--t");
    });

  /** snapshots the grid, so `useLayoutEffect` slides the cards that move */
  const rememberGridPositions = () => {
    if (!gridRef.current || prefersReducedMotion()) {
      return;
    }
    gridRectsRef.current = new Map(
      [...gridRef.current.querySelectorAll<HTMLElement>("[data-note-id]")].map(
        (card) => [card.dataset.noteId!, card.getBoundingClientRect()],
      ),
    );
  };

  /** the note goes into the folder: pill into the pocket, then it closes */
  const dropIntoFolder = (noteId: string, folderId: string) => {
    const folderElement = folderElementsRef.current.get(folderId);
    const pocket = folderElement?.querySelector(
      ".notes-gallery__folder-pocket",
    );
    const ghost = ghostRef.current;
    // the note moves while the pill is still flying, so the grid closes
    // the gap at the same time (its paper shows once the pill lands)
    const settle = () => {
      rememberGridPositions();
      moveNote(noteId, folderId);
      setDroppedInto((droppedInto) => {
        const next = new Map(droppedInto);
        next.set(folderId, [
          noteId,
          ...(next.get(folderId) ?? []).filter((id) => id !== noteId),
        ]);
        return next;
      });
    };
    if (!pocket || !ghost || prefersReducedMotion()) {
      setGhostNoteId(null);
      settle();
      resetFolderProximity();
      return;
    }
    setLanding({ folderId, noteId });
    const rect = pocket.getBoundingClientRect();
    const x = rect.left + rect.width / 2 - 26;
    const y = rect.top - 20;
    // starts moving at once (no pause when the button is released)
    const flight = ghost.animate(
      [
        { transform: ghost.style.transform, opacity: 1 },
        {
          transform: `translate(${x}px, ${y - 14}px) rotate(0deg) scale(.46)`,
          opacity: 0.95,
          offset: 0.6,
        },
        { transform: `translate(${x}px, ${y + 16}px) scale(.2)`, opacity: 0 },
      ],
      { duration: 380, easing: "cubic-bezier(.22,.75,.3,1)", fill: "forwards" },
    );
    later(settle, 200);
    flight.onfinish = () => {
      setGhostNoteId(null);
      setLanding(null);
      setArrived({ folderId, noteId });
      setClosingFolderId(folderId);
      resetFolderProximity();
      later(() => {
        setClosingFolderId(null);
        setArrived(null);
      }, 650);
    };
  };

  /** a drop outside any folder: the pill goes back to its card */
  const flyGhostBack = (noteId: string) => {
    const ghost = ghostRef.current;
    const card = gridRef.current?.querySelector(
      `[data-note-id="${CSS.escape(noteId)}"]`,
    );
    if (!ghost || !card || prefersReducedMotion()) {
      setGhostNoteId(null);
      return;
    }
    const rect = card.getBoundingClientRect();
    const flight = ghost.animate(
      [
        { transform: ghost.style.transform, opacity: 1 },
        {
          transform: `translate(${rect.left + rect.width / 2 - 26}px, ${
            rect.top + rect.height / 2 - 24
          }px) scale(.9)`,
          opacity: 0,
        },
      ],
      { duration: 320, easing: "cubic-bezier(.3,.7,.2,1)", fill: "forwards" },
    );
    flight.onfinish = () => setGhostNoteId(null);
  };

  // while dragging a note: the pill glides after the pointer and the
  // folders nearby open, more as it gets closer. One loop per frame does it
  // all: reads first (the folders' places, kept from the start of the drag),
  // then writes, and only what changed
  useEffect(() => {
    if (!draggedNote) {
      return;
    }
    let frame = 0;
    let lastTime = 0;
    const pill = {
      x: pointerRef.current.x,
      y: pointerRef.current.y,
      rotation: 0,
    };
    let folderRects = new Map<string, DOMRect>();
    const measureFolders = () => {
      folderRects = new Map(
        [...folderElementsRef.current].map(([id, element]) => [
          id,
          element.getBoundingClientRect(),
        ]),
      );
    };
    measureFolders();
    const written = new Map<string, string>();
    const write = (element: HTMLElement, key: string, value: string) => {
      const id = `${element.dataset.folderId}:${key}`;
      if (written.get(id) !== value) {
        written.set(id, value);
        element.style.setProperty(key, value);
      }
    };
    let lastPointer = { x: NaN, y: NaN };
    // how open each folder is, easing toward where the pointer says (CSS
    // transitions restarted every frame would wobble)
    const openness = new Map<
      string,
      { p: number; t: number; P: number; T: number }
    >();

    const easeFolders = (frames: number) => {
      const ease = 1 - Math.pow(1 - 0.3, frames);
      openness.forEach((state, id) => {
        const element = folderElementsRef.current.get(id);
        if (!element) {
          return;
        }
        state.p += (state.P - state.p) * ease;
        state.t += (state.T - state.t) * ease;
        if (Math.abs(state.P - state.p) < 0.002) {
          state.p = state.P;
        }
        if (Math.abs(state.T - state.t) < 0.002) {
          state.t = state.T;
        }
        write(element, "--p", state.p.toFixed(3));
        write(element, "--t", state.t.toFixed(3));
      });
    };

    const updateFolders = () => {
      const pointer = pointerRef.current;
      let hovered: { id: string; canDrop: boolean } | null = null;
      folderRects.forEach((rect, id) => {
        const folder = galleryFolders.find((folder) => folder.id === id);
        if (!folder) {
          return;
        }
        const canDrop = canMoveNoteTo(draggedNote, folder);
        const distance = distanceToRect(rect, pointer.x, pointer.y);
        const isInside = distance === 0;
        const state = openness.get(id) ?? { p: 0, t: 0, P: 0, T: 0 };
        state.P = canDrop ? Math.max(0, 1 - distance / FOLDER_OPEN_RADIUS) : 0;
        state.T = isInside && canDrop ? 1 : 0;
        openness.set(id, state);
        if (isInside) {
          hovered = { id, canDrop };
        }
      });
      const next = hovered as { id: string; canDrop: boolean } | null;
      const current = hoveredFolderRef.current;
      if (current?.id === next?.id && current?.canDrop === next?.canDrop) {
        return;
      }
      hoveredFolderRef.current = next;
      setHoveredFolder(next);
      // a folder refusing the note shakes its head once
      if (next && !next.canDrop) {
        const element = folderElementsRef.current.get(next.id);
        element?.classList.remove("notes-gallery__folder--shake");
        // restarts the animation
        void element?.offsetWidth;
        element?.classList.add("notes-gallery__folder--shake");
      }
    };

    const tick = (time: number) => {
      // the same feel at 60 and 120 frames a second
      const frames = lastTime ? Math.min((time - lastTime) / 16.7, 3) : 1;
      lastTime = time;
      const pointer = pointerRef.current;
      const follow = 1 - Math.pow(1 - 0.45, frames);
      const dx = (pointer.x - pill.x) * follow;
      pill.x += dx;
      pill.y += (pointer.y - pill.y) * follow;
      // tilts with the speed, and levels smoothly when it stops
      const tilt = Math.max(-7, Math.min(7, (dx / frames) * 0.5));
      pill.rotation += (tilt - pill.rotation) * (1 - Math.pow(0.8, frames));
      placeGhost(pill.x, pill.y, pill.rotation, 1.02);
      if (pointer.x !== lastPointer.x || pointer.y !== lastPointer.y) {
        lastPointer = { x: pointer.x, y: pointer.y };
        updateFolders();
      }
      easeFolders(frames);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);

    const onDragOver = (event: DragEvent) => {
      // the last `drag` events of a drop can come at (0, 0)
      if (!event.clientX && !event.clientY) {
        return;
      }
      pointerRef.current.x = event.clientX;
      pointerRef.current.y = event.clientY;
    };
    // the folders move if the gallery scrolls or the window changes size
    const onLayoutChange = () => {
      measureFolders();
      lastPointer = { x: NaN, y: NaN };
    };
    document.addEventListener("dragover", onDragOver);
    window.addEventListener("scroll", onLayoutChange, true);
    window.addEventListener("resize", onLayoutChange);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      window.removeEventListener("scroll", onLayoutChange, true);
      window.removeEventListener("resize", onLayoutChange);
      cancelAnimationFrame(frame);
    };
    // the folders and note at the start of the drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draggedNote?.id]);

  // the pill appears where the drag started
  useLayoutEffect(() => {
    const ghost = ghostRef.current;
    if (!ghostNoteId || !ghost) {
      return;
    }
    const { x, y } = pointerRef.current;
    placeGhost(x, y, 0, 1.02);
    if (!prefersReducedMotion()) {
      // `scale` and not `transform`: the drag loop keeps moving it meanwhile
      ghost.animate(
        [
          { opacity: 0, scale: "0.8" },
          { opacity: 1, scale: "1" },
        ],
        { duration: 200, easing: "cubic-bezier(.2,.9,.3,1.25)" },
      );
    }
  }, [ghostNoteId]);

  const startDrag = (note: NoteSummary, event: React.DragEvent) => {
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setDraggedNoteId(note.id);
    setGhostNoteId(note.id);
  };

  const endDrag = (note: NoteSummary, event: React.DragEvent) => {
    const wasDropped = event.dataTransfer.dropEffect !== "none";
    setDraggedNoteId(null);
    setDropTarget(null);
    setHoveredFolder(null);
    hoveredFolderRef.current = null;
    // dropped: `onDrop` took the pill and the folder from here
    if (!wasDropped) {
      resetFolderProximity();
      flyGhostBack(note.id);
    }
  };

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
        setHoveredFolder(null);
        hoveredFolderRef.current = null;
        const noteId = event.dataTransfer.getData(NOTE_DRAG_TYPE);
        if (!noteId) {
          return;
        }
        if (targetFolderId && folderElementsRef.current.has(targetFolderId)) {
          dropIntoFolder(noteId, targetFolderId);
        } else {
          setGhostNoteId(null);
          rememberGridPositions();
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

  // a card left (or moved): the others slide to their new place
  useLayoutEffect(() => {
    const before = gridRectsRef.current;
    if (!before || !gridRef.current) {
      return;
    }
    gridRectsRef.current = null;
    gridRef.current
      .querySelectorAll<HTMLElement>("[data-note-id]")
      .forEach((card) => {
        const from = before.get(card.dataset.noteId!);
        if (!from) {
          return;
        }
        const to = card.getBoundingClientRect();
        const dx = from.left - to.left;
        const dy = from.top - to.top;
        if (dx || dy) {
          card.animate(
            [
              { transform: `translate(${dx}px, ${dy}px)` },
              { transform: "none" },
            ],
            { duration: 380, easing: "cubic-bezier(.2,.9,.3,1.1)" },
          );
        }
      });
  }, [visibleNotes]);

  // each folder's count and the notes peeking out of it, from the notes
  // loaded, so they change as soon as a note is dropped
  const folderContents = useMemo(() => {
    const contents = new Map<
      string,
      { count: number; papers: NoteSummary[] }
    >();
    galleryFolders.forEach((folder) => {
      // most recent first
      const folderNotes = (notes ?? []).filter((note) =>
        folder.kind === "favorites"
          ? note.isFavorite
          : note.folderId === folder.id,
      );
      const dropped = (droppedInto.get(folder.id) ?? [])
        .map((id) => folderNotes.find((note) => note.id === id))
        .filter((note): note is NoteSummary => !!note);
      contents.set(folder.id, {
        count: notes ? folderNotes.length : folder.noteCount,
        papers: [
          ...dropped,
          ...folderNotes.filter((note) => !dropped.includes(note)),
        ].slice(0, FOLDER_PAPERS),
      });
    });
    return contents;
  }, [galleryFolders, notes, droppedInto]);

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

  /** what dropping the note there does, shown on the pill */
  const getGhostHint = () => {
    if (dropTarget === ROOT_DROP_TARGET) {
      return {
        text: isFavoritesView ? "Tirar das favoritas" : "Tirar da pasta",
      };
    }
    const folderId = landing?.folderId ?? hoveredFolder?.id;
    const folder = galleryFolders.find((folder) => folder.id === folderId);
    if (!folder) {
      return null;
    }
    if (!landing && !hoveredFolder?.canDrop) {
      return {
        text: folder.kind === "daily" ? "Só notas diárias" : "Já é favorita",
        refused: true,
      };
    }
    return {
      text:
        folder.kind === "favorites" ? "Favoritar" : `Mover para ${folder.name}`,
    };
  };

  const showFolders = !isSearching && !currentFolder && !!galleryFolders.length;
  const isEmpty = notes && !notes.length && !galleryFolders.length;

  return (
    <div
      className={clsx("notes-gallery", {
        "notes-gallery--dark": editorTheme === "dark",
        "notes-gallery--dragging": !!draggedNoteId,
        "notes-gallery--selecting": isSelecting,
      })}
      onScroll={(event) => setIsScrolled(event.currentTarget.scrollTop > 4)}
    >
      <header
        className={clsx("notes-gallery__header", {
          "notes-gallery__header--scrolled": isScrolled,
        })}
      >
        <div className="notes-gallery__history">
          <HistoryButtons className="notes-gallery__history-button" />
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
          className="notes-gallery__tool"
          onClick={openDailyNote}
          title='Nota de hoje: abre a nota de hoje na pasta "Notas Diárias", criando-a se ainda não existir'
          aria-label="Nota de hoje"
        >
          {calendarIcon}
        </button>
        {!currentFolder && (
          <button
            type="button"
            className="notes-gallery__tool"
            onClick={createFolder}
            title="Nova pasta"
            aria-label="Nova pasta"
          >
            {folderPlusIcon}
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
          className="notes-gallery__tool notes-gallery__settings"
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
            {galleryFolders.map((folder) => {
              const { count, papers } = folderContents.get(folder.id) ?? {
                count: folder.noteCount,
                papers: [],
              };
              return (
                <FolderCard
                  key={folder.id}
                  ref={(element) => {
                    if (element) {
                      folderElementsRef.current.set(folder.id, element);
                    } else {
                      folderElementsRef.current.delete(folder.id);
                    }
                  }}
                  folder={folder}
                  papers={papers}
                  count={count}
                  arrivedNoteId={
                    arrived?.folderId === folder.id ? arrived.noteId : null
                  }
                  landingNoteId={
                    landing?.folderId === folder.id ? landing.noteId : null
                  }
                  isDropTarget={dropTarget === folder.id}
                  isDropDisabled={isDropDisabled(folder)}
                  isLanding={landing?.folderId === folder.id}
                  isClosing={closingFolderId === folder.id}
                  title={
                    isDropDisabled(folder)
                      ? folder.kind === "daily"
                        ? 'Só notas criadas por "Nota de hoje" ficam nesta pasta'
                        : "Essa nota já é favorita"
                      : folder.kind === "favorites"
                      ? "As notas marcadas com a estrela, de todas as pastas (solte uma nota aqui para favoritá-la)"
                      : undefined
                  }
                  dropProps={dropTargetProps(folder.id)}
                  onOpen={() => onOpenFolder(folder.id)}
                  onRename={() => renameFolder(folder)}
                  onDelete={() => deleteFolder(folder)}
                />
              );
            })}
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

      <ul ref={gridRef} className="notes-gallery__grid">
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
            isLeaving={
              landing?.noteId === note.id &&
              landing.folderId !== FAVORITES_FOLDER_ID
            }
            isSelected={selectedIds.has(note.id)}
            isSelecting={isSelecting}
            onToggleSelected={(event) => toggleSelected(note, event)}
            onToggleFavorite={() => setFavorite(note, !note.isFavorite)}
            onOpen={() => onOpenNote(note)}
            onRename={() => renameNote(note)}
            onDuplicate={() => run(() => notesApi.duplicate(note.id))}
            onDelete={() => deleteNote(note)}
            onDragStart={(event) => startDrag(note, event)}
            onDragEnd={(event) => endDrag(note, event)}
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

      {ghostNote && (
        <DragGhost
          ref={ghostRef}
          note={ghostNote}
          folderName={
            ghostNote.folderId
              ? folderNames.get(ghostNote.folderId) ?? "Minhas notas"
              : "Minhas notas"
          }
          hint={getGhostHint()}
        />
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
