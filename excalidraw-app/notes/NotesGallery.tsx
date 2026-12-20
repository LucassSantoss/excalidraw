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
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useHandleAppTheme } from "../useHandleAppTheme";

import { normalizeForSearch } from "./folderSearch";
import { HistoryButtons } from "./HistoryButtons";
import {
  calendarIcon,
  checkIcon,
  chevronRightIcon,
  folderIcon,
  folderMoveIcon,
  folderPlusIcon,
  homeIcon,
  notesMapIcon,
  settingsIcon,
  starIcon,
  templateIcon,
} from "./icons";
import {
  FAVORITES_FOLDER_ID,
  foldersApi,
  getFolderAncestry,
  getFolderPaths,
  isFolderInside,
  notesApi,
} from "./notesApi";
import { NewNoteButton } from "./NewNoteButton";
import {
  createNoteFromTemplate,
  getOrCreateDailyNote,
  getTemplates,
  TEMPLATE_DATE_PLACEHOLDER,
} from "./noteTemplates";
import { usePromptDialog } from "./PromptDialog";
import { formatShortcut, useSearchShortcut } from "./searchShortcut";
import { NotesMap } from "./NotesMap";
import { SettingsDialog } from "./SettingsDialog";
import { renderThumbnail } from "./thumbnail";

import "./NotesGallery.scss";

import type { Folder, NoteSummary } from "./notesApi";

const UNTITLED = "Sem título";

/** drag & drop payload type for moving notes between folders */
const NOTE_DRAG_TYPE = "application/x-excalidraw-note";
/** drag & drop payload type for moving folders into other folders */
const FOLDER_DRAG_TYPE = "application/x-excalidraw-folder";

/** what's being dragged: a note or a folder */
type DragItem = { type: "note"; id: string } | { type: "folder"; id: string };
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

/** whether the window matches a media query, following it as it resizes */
const useMediaQuery = (query: string) =>
  useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    () => !!window.matchMedia?.(query).matches,
  );

/**
 * How many folders above the current one the path shows by name, as the
 * window narrows (the others become "…"): the first and the parent, then
 * the parent only, then none.
 */
const usePathRoom = () => {
  const isMedium = useMediaQuery("(max-width: 1440px)");
  const isNarrow = useMediaQuery("(max-width: 1000px)");
  return isNarrow ? 0 : isMedium ? 1 : 2;
};
/** where deleted notes go, said when deleting */
const TRASH_MESSAGE =
  "Ela vai para a lixeira, nas Configurações, e pode ser restaurada por 30 dias.";
const TRASH_MESSAGE_MANY =
  "Elas vão para a lixeira, nas Configurações, e podem ser restauradas por 30 dias.";

/** the gallery's search shows every note it finds */
const SEARCH_LIMIT = 1000;
/** how long after the last key the search runs */
const SEARCH_DEBOUNCE_MS = 120;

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

const pluralizeFolders = (count: number) =>
  `${count} ${count === 1 ? "pasta" : "pastas"}`;

/** e.g. "2 pastas · 3 notas", "1 nota", "Vazia" */
const describeContents = (folderCount: number, noteCount: number) =>
  [
    folderCount && pluralizeFolders(folderCount),
    noteCount && pluralizeNotes(noteCount),
  ]
    .filter(Boolean)
    .join(" · ") || "Vazia";

const isGalleryDrag = (event: React.DragEvent) =>
  event.dataTransfer.types.includes(NOTE_DRAG_TYPE) ||
  event.dataTransfer.types.includes(FOLDER_DRAG_TYPE);

/** the daily notes folder only holds daily notes; dropping a note on
 * "Favoritas" stars it (so a starred note has nothing to do there) */
const canMoveNoteTo = (note: NoteSummary, folder: Folder | null) =>
  folder?.kind === "daily"
    ? note.isDaily
    : folder?.kind === "templates"
    ? !note.isDaily
    : folder?.kind !== "favorites" || !note.isFavorite;

/**
 * Folders hold folders, except the app-managed ones ("Notas Diárias",
 * "Favoritas"); and not itself or a folder inside it, which would make a loop.
 * `null`: the root
 */
const canMoveFolderTo = (
  folders: readonly Folder[],
  folder: Folder,
  target: Folder | null,
) =>
  !target
    ? !!folder.parentId
    : !target.kind &&
      target.id !== folder.parentId &&
      !isFolderInside(folders, target.id, folder.id);

const getFolderIcon = (folder: Folder) =>
  folder.kind === "daily"
    ? calendarIcon
    : folder.kind === "favorites"
    ? starIcon
    : folder.kind === "templates"
    ? templateIcon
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
/** what peeks out of a folder: its last notes, and its folders */
type FolderPaper =
  | { type: "note"; note: NoteSummary }
  | { type: "folder"; folder: Folder };

const getPaperId = (paper: FolderPaper) =>
  paper.type === "note" ? paper.note.id : paper.folder.id;

const FolderCard = forwardRef<
  HTMLLIElement,
  {
    folder: Folder;
    papers: FolderPaper[];
    /** e.g. "2 pastas · 3 notas" */
    contents: string;
    /** the note or folder arriving after a drop, falling into place */
    arrivedId: string | null;
    /** the note or folder flying into the pocket, shown once it arrives */
    landingId: string | null;
    isDropTarget: boolean;
    isDropDisabled: boolean;
    /** something was dropped: held open while it goes in */
    isLanding: boolean;
    /** closing after a drop */
    isClosing: boolean;
    /** this folder is being dragged */
    isDragging: boolean;
    /** dropped into another folder: fading out before it leaves */
    isLeaving: boolean;
    title?: string;
    dropProps: React.HTMLAttributes<HTMLLIElement>;
    onOpen: () => void;
    onRename: () => void;
    onDelete: () => void;
    onDragStart: (event: React.DragEvent) => void;
    onDragEnd: (event: React.DragEvent) => void;
  }
>(
  (
    {
      folder,
      papers,
      contents,
      arrivedId,
      landingId,
      isDropTarget,
      isDropDisabled,
      isLanding,
      isClosing,
      isDragging,
      isLeaving,
      title,
      dropProps,
      onOpen,
      onRename,
      onDelete,
      onDragStart,
      onDragEnd,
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
        "notes-gallery__folder--dragging": isDragging,
        "notes-gallery__folder--leaving": isLeaving,
      })}
      title={title}
      // app-managed folders stay where they are
      draggable={!folder.kind}
      onDragStart={
        folder.kind
          ? undefined
          : (event) => {
              event.dataTransfer.setData(FOLDER_DRAG_TYPE, folder.id);
              event.dataTransfer.effectAllowed = "move";
              hideDragImage(event.dataTransfer);
              onDragStart(event);
            }
      }
      onDragEnd={folder.kind ? undefined : onDragEnd}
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
            {papers.map((paper, index) => (
              <span
                key={getPaperId(paper)}
                data-index={index}
                className={clsx("notes-gallery__folder-paper", {
                  "notes-gallery__folder-paper--folder":
                    paper.type === "folder",
                  "notes-gallery__folder-paper--arrived":
                    getPaperId(paper) === arrivedId,
                  "notes-gallery__folder-paper--landing":
                    getPaperId(paper) === landingId,
                })}
              >
                {paper.type === "folder" ? (
                  // a folder inside: a little folder with its name
                  <span className="notes-gallery__folder-paper-folder">
                    {folderIcon}
                    <span>{paper.folder.name}</span>
                  </span>
                ) : (
                  paper.note.hasThumbnail && (
                    <img
                      src={notesApi.thumbnailURL(paper.note)}
                      alt=""
                      loading="lazy"
                      draggable={false}
                    />
                  )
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
          {/* a new count rolls in after a drop */}
          <span key={contents}>{contents}</span>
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

/** the note or folder being dragged, as a glass pill following the pointer */
const DragGhost = forwardRef<
  HTMLDivElement,
  {
    /** the note's thumbnail; a folder icon for a folder */
    note: NoteSummary | null;
    title: string;
    /** where it is, e.g. "Trabalho · 18/12" */
    subtitle: string;
    hint: { text: string; refused?: boolean } | null;
  }
>(({ note, title, subtitle, hint }, ref) => (
  <div
    ref={ref}
    className={clsx("notes-gallery__ghost", {
      "notes-gallery__ghost--on-target": hint && !hint.refused,
      "notes-gallery__ghost--refused": hint?.refused,
    })}
    aria-hidden
  >
    <span
      className={clsx("notes-gallery__ghost-thumbnail", {
        "notes-gallery__ghost-thumbnail--folder": !note,
      })}
    >
      {note
        ? note.hasThumbnail && (
            <img src={notesApi.thumbnailURL(note)} alt="" draggable={false} />
          )
        : folderIcon}
    </span>
    <span className="notes-gallery__ghost-meta">
      <span className="notes-gallery__ghost-title">{title}</span>
      <span className="notes-gallery__ghost-folder">{subtitle}</span>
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
  // lowercase, without accents, like the quick search ("reuniao" finds
  // "Reunião")
  const normalizedQuery = normalizeForSearch(query);
  const isSearching = !!normalizedQuery;
  // the notes the search finds (by title, by the text in the drawing, in
  // its cards and PDFs: the same search as the quick search), best first;
  // `null` while it runs
  const [searchResultIds, setSearchResultIds] = useState<string[] | null>(null);
  // the note or folder being dragged
  const [dragged, setDragged] = useState<DragItem | null>(null);
  const draggedNoteId = dragged?.type === "note" ? dragged.id : null;
  const draggedFolderId = dragged?.type === "folder" ? dragged.id : null;
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // anchor of shift-click range selections
  const [lastToggledId, setLastToggledId] = useState<string | null>(null);
  const { prompt, confirm, dialog } = usePromptDialog();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  // the header gets a hairline once the notes scroll under it
  const [isScrolled, setIsScrolled] = useState(false);

  // dragging a note or folder: the pill following the pointer, the folder
  // under it
  const ghostRef = useRef<HTMLDivElement>(null);
  const [ghost, setGhost] = useState<DragItem | null>(null);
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
    item: DragItem;
  } | null>(null);
  const [closingFolderId, setClosingFolderId] = useState<string | null>(null);
  const [arrived, setArrived] = useState<{
    folderId: string;
    itemId: string;
  } | null>(null);
  // the notes and folders dropped into each folder since the gallery opened
  // stay in front of its stack (moving a note doesn't change its date)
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
      parentId: null,
      createdAt: 0,
      noteCount: notes?.filter((note) => note.isFavorite).length ?? 0,
    }),
    [notes],
  );

  // a folder that no longer exists (e.g. deleted) falls back to the root. An
  // app-managed folder left empty stays open until leaving it
  const currentFolder =
    folderId === FAVORITES_FOLDER_ID
      ? favoritesFolder
      : folders.find((folder) => folder.id === folderId);
  const currentFolderId = currentFolder?.id ?? null;
  const isFavoritesView = currentFolder?.kind === "favorites";
  const isTemplatesView = currentFolder?.kind === "templates";
  const templates = useMemo(
    () => getTemplates(notes ?? [], folders),
    [notes, folders],
  );

  // the folders shown: at the root, those at the root, "Favoritas" and
  // "Notas Diárias" only while they hold notes (they come back with the
  // first favorite or daily note); in a folder, the folders inside it
  // (app-managed folders hold none)
  const browsedFolders = useMemo(
    () =>
      !currentFolderId
        ? [
            ...(favoritesFolder.noteCount ? [favoritesFolder] : []),
            ...folders.filter(
              (folder) =>
                !folder.parentId &&
                (folder.kind !== "daily" || folder.noteCount),
            ),
          ]
        : folders.filter((folder) => folder.parentId === currentFolderId),
    [favoritesFolder, folders, currentFolderId],
  );

  // while searching: the folders whose name has every word typed, from
  // every level, like the quick search
  const galleryFolders = useMemo(() => {
    if (!isSearching) {
      return browsedFolders;
    }
    const words = normalizedQuery.split(/\s+/);
    return [
      ...(favoritesFolder.noteCount ? [favoritesFolder] : []),
      ...folders.filter(
        (folder) => folder.kind !== "daily" || folder.noteCount,
      ),
    ].filter((folder) => {
      const name = normalizeForSearch(folder.name);
      return words.every((word) => name.includes(word));
    });
  }, [isSearching, normalizedQuery, browsedFolders, favoritesFolder, folders]);

  // the search runs on the server, a moment after typing stops
  useEffect(() => {
    if (!isSearching) {
      setSearchResultIds(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      notesApi
        .search(query, { signal: controller.signal }, null, SEARCH_LIMIT)
        .then((results) => setSearchResultIds(results.map(({ id }) => id)))
        .catch((error) => {
          if (!controller.signal.aborted) {
            console.error("Failed to search the notes", error);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // `notes` too: a note renamed or edited while searching
  }, [query, isSearching, notes]);

  /** any folder, "Favoritas" included */
  const findFolder = (id: string | null) =>
    id === FAVORITES_FOLDER_ID
      ? favoritesFolder
      : folders.find((folder) => folder.id === id) ?? null;

  // the folders above the current one, from the root down
  const ancestors = useMemo(
    () => getFolderAncestry(folders, currentFolderId).slice(0, -1),
    [folders, currentFolderId],
  );

  // the folders of the path shown as "…"
  const pathRoom = usePathRoom();
  const hiddenAncestors = useMemo(() => {
    if (ancestors.length <= pathRoom) {
      return [];
    }
    // room for 2: the first and the parent; for 1: the parent
    return pathRoom === 2
      ? ancestors.slice(1, -1)
      : ancestors.slice(0, ancestors.length - pathRoom);
  }, [ancestors, pathRoom]);

  // where each folder is, e.g. "Trabalho › Clientes"
  const folderPaths = useMemo(() => getFolderPaths(folders), [folders]);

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

  const createNoteFrom = (template: NoteSummary) =>
    createNoteFromTemplate(template.id, currentFolderId)
      .then(onOpenNote)
      .catch((error) => setError(error.message));

  /** opens "Modelos", created the first time */
  const openTemplates = () =>
    foldersApi
      .templates()
      .then(async (folder) => {
        await refresh();
        onOpenFolder(folder.id);
      })
      .catch((error) => setError(error.message));

  const openDailyNote = () =>
    getOrCreateDailyNote(new Date())
      .then(onOpenNote)
      .catch((error) => setError(error.message));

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
      message: TRASH_MESSAGE,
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

  /** moves a folder into another one (`null`: to the root) */
  const moveFolder = (id: string, targetFolderId: string | null) => {
    const folder = folders.find((folder) => folder.id === id);
    if (
      !folder ||
      !canMoveFolderTo(folders, folder, findFolder(targetFolderId))
    ) {
      return;
    }
    // optimistic, so the card leaves the current view right away
    setFolders((folders) =>
      folders.map((folder) =>
        folder.id === id ? { ...folder, parentId: targetFolderId } : folder,
      ),
    );
    run(() => foldersApi.move(id, targetFolderId));
  };

  const moveItem = (item: DragItem, targetFolderId: string | null) =>
    item.type === "note"
      ? moveNote(item.id, targetFolderId)
      : moveFolder(item.id, targetFolderId);

  /** a new folder goes into the folder being browsed */
  const createFolder = async () => {
    const parent = currentFolder && !currentFolder.kind ? currentFolder : null;
    const name = await prompt({
      title: parent ? `Nova pasta em "${parent.name}"` : "Nova pasta",
      confirmLabel: "Criar pasta",
      placeholder: "Nome da pasta",
    });
    if (name) {
      run(() => foldersApi.create(name, parent?.id ?? null));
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

  /** what was inside (notes and folders) moves up one level */
  const deleteFolder = async (folder: Folder) => {
    const noteCount = notes
      ? notes.filter((note) => note.folderId === folder.id).length
      : folder.noteCount;
    const folderCount = folders.filter(
      (child) => child.parentId === folder.id,
    ).length;
    const parentName = folder.parentId
      ? folderPaths.get(folder.parentId) ?? "Minhas notas"
      : "Minhas notas";
    const contents = [
      folderCount && pluralizeFolders(folderCount),
      noteCount && pluralizeNotes(noteCount),
    ]
      .filter(Boolean)
      .join(" e ");
    const confirmed = await confirm({
      title: `Excluir a pasta "${folder.name}"?`,
      message: contents
        ? `O que está dentro dela (${contents}) vai para "${parentName}". Nenhuma nota é apagada.`
        : "A pasta está vazia.",
      confirmLabel: "Excluir pasta",
      danger: true,
    });
    if (confirmed) {
      // browsing it (or a folder inside it): back to where it was
      if (isFolderInside(folders, currentFolderId, folder.id)) {
        onOpenFolder(folder.parentId);
      }
      run(() => foldersApi.remove(folder.id));
    }
  };

  /** whether the note or folder being dragged can go into `folder` */
  const canDropInto = (item: DragItem | null, folder: Folder | null) => {
    if (item?.type === "note") {
      const note = notes?.find((note) => note.id === item.id);
      return !note || canMoveNoteTo(note, folder);
    }
    if (item?.type === "folder") {
      const moved = folders.find((folder) => folder.id === item.id);
      return !moved || canMoveFolderTo(folders, moved, folder);
    }
    return true;
  };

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

  /** the note and folder cards on screen, by `note:id` / `folder:id` */
  const getGridCards = () =>
    [
      ...(gridRef.current?.querySelectorAll<HTMLElement>("[data-note-id]") ??
        []),
      ...folderElementsRef.current.values(),
    ].map(
      (card) =>
        [
          card.dataset.noteId
            ? `note:${card.dataset.noteId}`
            : `folder:${card.dataset.folderId}`,
          card,
        ] as const,
    );

  /** snapshots the grid, so `useLayoutEffect` slides the cards that move */
  const rememberGridPositions = () => {
    if (prefersReducedMotion()) {
      return;
    }
    gridRectsRef.current = new Map(
      getGridCards().map(([key, card]) => [key, card.getBoundingClientRect()]),
    );
  };

  /**
   * the note or folder goes into the folder: pill into the pocket, then it
   * closes
   */
  const dropIntoFolder = (item: DragItem, folderId: string) => {
    const folderElement = folderElementsRef.current.get(folderId);
    const pocket = folderElement?.querySelector(
      ".notes-gallery__folder-pocket",
    );
    const ghost = ghostRef.current;
    // the note moves while the pill is still flying, so the grid closes
    // the gap at the same time (its paper shows once the pill lands)
    const settle = () => {
      rememberGridPositions();
      moveItem(item, folderId);
      setDroppedInto((droppedInto) => {
        const next = new Map(droppedInto);
        next.set(folderId, [
          item.id,
          ...(next.get(folderId) ?? []).filter((id) => id !== item.id),
        ]);
        return next;
      });
    };
    if (!pocket || !ghost || prefersReducedMotion()) {
      setGhost(null);
      settle();
      resetFolderProximity();
      return;
    }
    setLanding({ folderId, item });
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
      setGhost(null);
      setLanding(null);
      setArrived({ folderId, itemId: item.id });
      setClosingFolderId(folderId);
      resetFolderProximity();
      later(() => {
        setClosingFolderId(null);
        setArrived(null);
      }, 650);
    };
  };

  /** a drop outside any folder: the pill goes back to its card */
  const flyGhostBack = (item: DragItem) => {
    const ghost = ghostRef.current;
    const card =
      item.type === "note"
        ? gridRef.current?.querySelector(
            `[data-note-id="${CSS.escape(item.id)}"]`,
          )
        : folderElementsRef.current.get(item.id);
    if (!ghost || !card || prefersReducedMotion()) {
      setGhost(null);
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
    flight.onfinish = () => setGhost(null);
  };

  // while dragging a note: the pill glides after the pointer and the
  // folders nearby open, more as it gets closer. One loop per frame does it
  // all: reads first (the folders' places, kept from the start of the drag),
  // then writes, and only what changed
  useEffect(() => {
    if (!dragged) {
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
        // a folder being dragged doesn't open for itself
        if (!folder || folder.id === dragged.id) {
          return;
        }
        const canDrop = canDropInto(dragged, folder);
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
    // the folders and the note or folder at the start of the drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragged?.type, dragged?.id]);

  // the pill appears where the drag started
  const ghostKey = ghost && `${ghost.type}:${ghost.id}`;
  useLayoutEffect(() => {
    const ghost = ghostRef.current;
    if (!ghostKey || !ghost) {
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
  }, [ghostKey]);

  const startDrag = (item: DragItem, event: React.DragEvent) => {
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setDragged(item);
    setGhost(item);
  };

  const endDrag = (item: DragItem, event: React.DragEvent) => {
    const wasDropped = event.dataTransfer.dropEffect !== "none";
    setDragged(null);
    setDropTarget(null);
    setHoveredFolder(null);
    hoveredFolderRef.current = null;
    // dropped: `onDrop` took the pill and the folder from here
    if (!wasDropped) {
      resetFolderProximity();
      flyGhostBack(item);
    }
  };

  /** whether what's being dragged can't be dropped into `folder` */
  const isDropDisabled = (folder: Folder | null) =>
    !!dragged && dragged.id !== folder?.id && !canDropInto(dragged, folder);

  /**
   * props making an element (a folder, a folder of the path) a drop target
   * for moving notes and folders into a folder (`null`: the root)
   */
  const dropTargetProps = (targetFolderId: string | null) => {
    const key = targetFolderId ?? ROOT_DROP_TARGET;
    const targetFolder = findFolder(targetFolderId);
    return {
      onDragOver: (event: React.DragEvent) => {
        // not accepting the drop shows the "not allowed" cursor
        if (
          isGalleryDrag(event) &&
          dragged?.id !== targetFolderId &&
          !isDropDisabled(targetFolder)
        ) {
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
        setDragged(null);
        setHoveredFolder(null);
        hoveredFolderRef.current = null;
        const noteId = event.dataTransfer.getData(NOTE_DRAG_TYPE);
        const folderId = event.dataTransfer.getData(FOLDER_DRAG_TYPE);
        const item: DragItem | null = noteId
          ? { type: "note", id: noteId }
          : folderId
          ? { type: "folder", id: folderId }
          : null;
        if (!item || item.id === targetFolderId) {
          return;
        }
        if (targetFolderId && folderElementsRef.current.has(targetFolderId)) {
          dropIntoFolder(item, targetFolderId);
        } else {
          // a folder of the path: the card just leaves the view
          setGhost(null);
          resetFolderProximity();
          rememberGridPositions();
          moveItem(item, targetFolderId);
        }
      },
    };
  };

  const visibleNotes = useMemo(() => {
    if (isSearching) {
      if (!searchResultIds) {
        // the first search is still running: meanwhile the notes whose
        // title has the words, so the grid doesn't blink empty
        return (notes ?? []).filter((note) =>
          normalizeForSearch(note.title || UNTITLED).includes(normalizedQuery),
        );
      }
      // search looks into every folder, best match first
      const byId = new Map((notes ?? []).map((note) => [note.id, note]));
      return searchResultIds
        .map((id) => byId.get(id))
        .filter((note): note is NoteSummary => !!note);
    }
    return sortFavoritesFirst(
      (notes ?? []).filter((note) =>
        isFavoritesView ? note.isFavorite : note.folderId === currentFolderId,
      ),
    );
  }, [
    notes,
    isSearching,
    normalizedQuery,
    searchResultIds,
    isFavoritesView,
    currentFolderId,
  ]);

  // a card left (or moved): the others slide to their new place
  useLayoutEffect(() => {
    const before = gridRectsRef.current;
    if (!before) {
      return;
    }
    gridRectsRef.current = null;
    getGridCards().forEach(([key, card]) => {
      const from = before.get(key);
      if (!from) {
        return;
      }
      const to = card.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (dx || dy) {
        card.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: 380, easing: "cubic-bezier(.2,.9,.3,1.1)" },
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleNotes, galleryFolders]);

  // each folder's contents ("2 pastas · 3 notas") and what peeks out of it,
  // from the notes and folders loaded, so they change as soon as something
  // is dropped
  const folderContents = useMemo(() => {
    const contents = new Map<
      string,
      { description: string; papers: FolderPaper[] }
    >();
    galleryFolders.forEach((folder) => {
      // most recent first
      const folderNotes: FolderPaper[] = (notes ?? [])
        .filter((note) =>
          folder.kind === "favorites"
            ? note.isFavorite
            : note.folderId === folder.id,
        )
        .map((note) => ({ type: "note", note }));
      const subfolders: FolderPaper[] = folders
        .filter((child) => child.parentId === folder.id)
        .map((child) => ({ type: "folder", folder: child }));
      const dropped = (droppedInto.get(folder.id) ?? [])
        .map((id) =>
          [...folderNotes, ...subfolders].find(
            (paper) => getPaperId(paper) === id,
          ),
        )
        .filter((paper): paper is FolderPaper => !!paper);
      // a folder inside sits in front, so it reads as holding folders
      const rest = [...subfolders.slice(0, 1), ...folderNotes, ...subfolders];
      const papers: FolderPaper[] = [];
      for (const paper of [...dropped, ...rest]) {
        if (!papers.some((other) => getPaperId(other) === getPaperId(paper))) {
          papers.push(paper);
        }
      }
      contents.set(folder.id, {
        description: describeContents(
          subfolders.length,
          notes ? folderNotes.length : folder.noteCount,
        ),
        papers: papers.slice(0, FOLDER_PAPERS),
      });
    });
    return contents;
  }, [galleryFolders, folders, notes, droppedInto]);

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
      message: ids.length === 1 ? TRASH_MESSAGE : TRASH_MESSAGE_MANY,
      confirmLabel: ids.length === 1 ? "Excluir" : "Excluir todas",
      danger: true,
    });
    if (confirmed) {
      clearSelection();
      run(() => notesApi.removeMany(ids));
    }
  };

  /** stars every selected note, or unstars them when all are starred */
  const areAllSelectedFavorite =
    isSelecting && selectedNotes.every((note) => note.isFavorite);
  const toggleSelectedFavorite = () => {
    const isFavorite = !areAllSelectedFavorite;
    const ids = new Set(
      selectedNotes
        .filter((note) => note.isFavorite !== isFavorite)
        .map((note) => note.id),
    );
    // optimistic, so the stars change right away
    setNotes(
      (notes) =>
        notes?.map((note) =>
          ids.has(note.id) ? { ...note, isFavorite } : note,
        ) ?? null,
    );
    // in "Favoritas", unstarred notes leave the view: so does the selection
    if (isFavoritesView && !isFavorite) {
      clearSelection();
    }
    run(() =>
      Promise.all([...ids].map((id) => notesApi.setFavorite(id, isFavorite))),
    );
  };

  /** where the selected notes can go: "Minhas notas" and the folders (as
   * a tree), but "Favoritas" (that's the star) and the ones none of them
   * can go to */
  const moveTargets = useMemo(() => {
    const targets: { folder: Folder | null; depth: number }[] = [
      { folder: null, depth: 0 },
    ];
    const addChildren = (parentId: string | null, depth: number) => {
      folders
        .filter(
          (folder) =>
            folder.parentId === parentId && folder.kind !== "favorites",
        )
        .forEach((folder) => {
          targets.push({ folder, depth });
          addChildren(folder.id, depth + 1);
        });
    };
    addChildren(null, 0);
    return targets.filter(({ folder }) =>
      selectedNotes.some((note) => canMoveNoteTo(note, folder)),
    );
  }, [folders, selectedNotes]);
  const [isMoveMenuOpen, setIsMoveMenuOpen] = useState(false);
  useEffect(() => {
    if (!isSelecting) {
      setIsMoveMenuOpen(false);
    }
  }, [isSelecting]);

  /** moves the selected notes (those that can go there) into a folder */
  const moveSelectedNotes = (targetFolderId: string | null) => {
    setIsMoveMenuOpen(false);
    const target = findFolder(targetFolderId);
    const moving = selectedNotes.filter(
      (note) => note.folderId !== targetFolderId && canMoveNoteTo(note, target),
    );
    if (!moving.length) {
      return;
    }
    const ids = new Set(moving.map((note) => note.id));
    clearSelection();
    // optimistic, so the cards leave the current view right away
    setNotes(
      (notes) =>
        notes?.map((note) =>
          ids.has(note.id) ? { ...note, folderId: targetFolderId } : note,
        ) ?? null,
    );
    run(() =>
      Promise.all([...ids].map((id) => notesApi.move(id, targetFolderId))),
    );
  };

  // Escape closes the "Mover para" menu, then clears the selection (unless
  // a dialog is open: it closes it)
  useEffect(() => {
    if (!isSelecting || dialog || isSettingsOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (isMoveMenuOpen) {
          setIsMoveMenuOpen(false);
        } else {
          clearSelection();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSelecting, dialog, isSettingsOpen, clearSelection, isMoveMenuOpen]);

  /** what dropping the note or folder there does, shown on the pill */
  const getGhostHint = () => {
    const item = landing?.item ?? ghost;
    if (dropTarget === ROOT_DROP_TARGET) {
      return {
        text:
          item?.type === "folder"
            ? "Mover para Minhas notas"
            : isFavoritesView
            ? "Tirar das favoritas"
            : "Tirar da pasta",
      };
    }
    // a folder of the path
    const crumb = ancestors.find((folder) => folder.id === dropTarget);
    if (crumb) {
      return { text: `Mover para ${crumb.name}` };
    }
    const folderId = landing?.folderId ?? hoveredFolder?.id;
    const folder = galleryFolders.find((folder) => folder.id === folderId);
    if (!folder) {
      return null;
    }
    if (!landing && !hoveredFolder?.canDrop) {
      return {
        text:
          item?.type === "folder"
            ? folder.kind === "favorites" || folder.kind === "templates"
              ? "Só guarda notas"
              : folder.kind === "daily"
              ? "Só notas diárias"
              : "Não cabe nela mesma"
            : folder.kind === "daily"
            ? "Só notas diárias"
            : folder.kind === "templates"
            ? "Nota diária não vira modelo"
            : "Já é favorita",
        refused: true,
      };
    }
    return {
      text:
        folder.kind === "favorites" ? "Favoritar" : `Mover para ${folder.name}`,
    };
  };

  /** why a folder doesn't take what's being dragged, on hover */
  const getRefusalTitle = (folder: Folder) =>
    folder.kind === "daily"
      ? dragged?.type === "folder"
        ? "Notas Diárias não guarda pastas"
        : 'Só notas criadas por "Nota de hoje" ficam nesta pasta'
      : folder.kind === "favorites"
      ? dragged?.type === "folder"
        ? "Favoritas não guarda pastas"
        : "Essa nota já é favorita"
      : folder.kind === "templates"
      ? dragged?.type === "folder"
        ? "Modelos não guarda pastas"
        : "Uma nota diária não pode virar modelo"
      : "Uma pasta não pode ir para dentro dela mesma";

  const ghostNote =
    ghost?.type === "note"
      ? notes?.find((note) => note.id === ghost.id)
      : undefined;
  const ghostFolder =
    ghost?.type === "folder"
      ? folders.find((folder) => folder.id === ghost.id)
      : undefined;

  const showFolders = !!galleryFolders.length;
  const isEmpty = notes && !notes.length && !galleryFolders.length;

  return (
    <div
      className={clsx("notes-gallery", {
        "notes-gallery--dark": editorTheme === "dark",
        "notes-gallery--dragging": !!dragged,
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
          <nav
            className={clsx("notes-gallery__breadcrumb", {
              // a deep path: the folders above get smaller to fit
              "notes-gallery__breadcrumb--deep": ancestors.length > 1,
            })}
            aria-label="Pastas"
          >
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
                  : "Voltar para Minhas notas (solte uma nota ou pasta aqui para levá-la para lá)"
              }
              {...dropTargetProps(null)}
            >
              Minhas notas
            </button>
            {/* the folders above: open them, or drop on them to move up */}
            {ancestors.map((folder, index) => (
              <Fragment key={folder.id}>
                {/* a long path (or a narrow window) keeps the first and the
                    parent, or only the parent, or none: the ones between
                    become one "…" */}
                {hiddenAncestors.includes(folder) ? (
                  folder === hiddenAncestors[0] && (
                    <>
                      {chevronRightIcon}
                      <button
                        type="button"
                        className="notes-gallery__crumb notes-gallery__crumb--more"
                        title={hiddenAncestors
                          .map((folder) => folder.name)
                          .join(" › ")}
                        onClick={() =>
                          onOpenFolder(
                            hiddenAncestors[hiddenAncestors.length - 1].id,
                          )
                        }
                      >
                        …
                      </button>
                    </>
                  )
                ) : (
                  <>
                    {chevronRightIcon}
                    <button
                      type="button"
                      className={clsx("notes-gallery__crumb", {
                        "notes-gallery__crumb--drop-target":
                          dropTarget === folder.id,
                      })}
                      onClick={() => onOpenFolder(folder.id)}
                      title={`Abrir ${folder.name} (solte uma nota ou pasta aqui para levá-la para lá)`}
                      {...dropTargetProps(folder.id)}
                    >
                      {folder.name}
                    </button>
                  </>
                )}
              </Fragment>
            ))}
            {chevronRightIcon}
            <h1
              className={clsx({
                "notes-gallery__favorites-title": isFavoritesView,
              })}
            >
              {getFolderIcon(currentFolder)}
              <span
                className="notes-gallery__title-text"
                title={currentFolder.name}
              >
                {currentFolder.name}
              </span>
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
          <h1>
            <span className="notes-gallery__title-text">Minhas notas</span>
          </h1>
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
        {/* the narrowest window: the search as a button (the quick search) */}
        <button
          type="button"
          className="notes-gallery__tool notes-gallery__search-button"
          onClick={onOpenSearch}
          title={`Buscar em todas as notas (${formatShortcut(searchShortcut)})`}
          aria-label="Buscar em todas as notas"
        >
          {searchIcon}
        </button>
        <button
          type="button"
          className="notes-gallery__tool"
          onClick={() => setIsMapOpen(true)}
          title="Mapa das notas: como as notas se ligam pelos @"
          aria-label="Mapa das notas"
        >
          {notesMapIcon}
        </button>
        <button
          type="button"
          className="notes-gallery__tool"
          onClick={openDailyNote}
          title='Nota de hoje: abre a nota de hoje na pasta "Notas Diárias", criando-a se ainda não existir'
          aria-label="Nota de hoje"
        >
          {calendarIcon}
        </button>
        {/* in a folder, the new folder goes inside it */}
        {!currentFolder?.kind && (
          <button
            type="button"
            className="notes-gallery__tool"
            onClick={createFolder}
            title={
              currentFolder
                ? `Nova pasta em "${currentFolder.name}"`
                : "Nova pasta"
            }
            aria-label="Nova pasta"
          >
            {folderPlusIcon}
          </button>
        )}
        {!currentFolder?.kind && (
          <NewNoteButton
            templates={templates}
            onCreateBlank={createNote}
            onCreateFromTemplate={createNoteFrom}
            onManageTemplates={openTemplates}
          />
        )}
        {isTemplatesView && (
          <button
            type="button"
            className="notes-gallery__create"
            onClick={createNote}
          >
            {PlusIcon}
            Novo modelo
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

      {isTemplatesView && (
        <p className="notes-gallery__hint">
          {templateIcon}
          <span>
            Estes modelos aparecem na seta do Nova nota. Abra um para editar.
            Escreva <code>{TEMPLATE_DATE_PLACEHOLDER}</code> em um texto para
            ele virar a data do dia na nota nova.
          </span>
        </p>
      )}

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
              const { description, papers } = folderContents.get(folder.id) ?? {
                description: describeContents(0, folder.noteCount),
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
                  contents={description}
                  arrivedId={
                    arrived?.folderId === folder.id ? arrived.itemId : null
                  }
                  landingId={
                    landing?.folderId === folder.id ? landing.item.id : null
                  }
                  isDropTarget={dropTarget === folder.id}
                  isDropDisabled={isDropDisabled(folder)}
                  isLanding={landing?.folderId === folder.id}
                  isClosing={closingFolderId === folder.id}
                  isDragging={draggedFolderId === folder.id}
                  isLeaving={
                    landing?.item.type === "folder" &&
                    landing.item.id === folder.id
                  }
                  title={
                    isDropDisabled(folder)
                      ? getRefusalTitle(folder)
                      : folder.kind === "favorites"
                      ? "As notas marcadas com a estrela, de todas as pastas (solte uma nota aqui para favoritá-la)"
                      : undefined
                  }
                  dropProps={dropTargetProps(folder.id)}
                  onOpen={() => onOpenFolder(folder.id)}
                  onRename={() => renameFolder(folder)}
                  onDelete={() => deleteFolder(folder)}
                  onDragStart={(event) =>
                    startDrag({ type: "folder", id: folder.id }, event)
                  }
                  onDragEnd={(event) =>
                    endDrag({ type: "folder", id: folder.id }, event)
                  }
                />
              );
            })}
          </ul>
          {!!visibleNotes.length && (
            <h2 className="notes-gallery__section-title">Notas</h2>
          )}
        </section>
      )}

      {isSearching &&
        searchResultIds &&
        !visibleNotes.length &&
        !galleryFolders.length && (
          <p className="notes-gallery__empty">
            Nenhuma nota ou pasta encontrada para "{query}".
          </p>
        )}

      {!isSearching &&
        currentFolder &&
        notes &&
        !visibleNotes.length &&
        !galleryFolders.length && (
          <p className="notes-gallery__empty">
            {currentFolder.kind === "daily"
              ? 'Use "Nota de hoje" para criar a nota do dia.'
              : currentFolder.kind === "templates"
              ? 'Nenhum modelo ainda. Crie um em "Novo modelo", ou abra uma nota e escolha "Salvar como modelo" no menu dela.'
              : currentFolder.kind === "favorites"
              ? "Nenhuma nota favorita. Marque a estrela de uma nota para encontrá-la aqui."
              : "Pasta vazia. Crie uma nota ou uma pasta aqui, ou arraste notas e pastas até ela."}
          </p>
        )}

      <ul ref={gridRef} className="notes-gallery__grid">
        {visibleNotes.map((note) => (
          <NoteCard
            key={note.id}
            note={note}
            folderName={
              (isSearching || isFavoritesView) && note.folderId
                ? folderPaths.get(note.folderId)
                : undefined
            }
            isDragging={draggedNoteId === note.id}
            isLeaving={
              landing?.item.type === "note" &&
              landing.item.id === note.id &&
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
            onDragStart={(event) =>
              startDrag({ type: "note", id: note.id }, event)
            }
            onDragEnd={(event) => endDrag({ type: "note", id: note.id }, event)}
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
            className="notes-gallery__selection-button"
            onClick={toggleSelectedFavorite}
            title={
              areAllSelectedFavorite
                ? "Tira a estrela das notas selecionadas"
                : "Põe estrela nas notas selecionadas"
            }
            aria-label={areAllSelectedFavorite ? "Desfavoritar" : "Favoritar"}
          >
            {starIcon}
            <span className="notes-gallery__selection-label">
              {areAllSelectedFavorite ? "Desfavoritar" : "Favoritar"}
            </span>
          </button>
          <div className="notes-gallery__move">
            <button
              type="button"
              className={clsx("notes-gallery__selection-button", {
                "notes-gallery__selection-button--open": isMoveMenuOpen,
              })}
              aria-haspopup="menu"
              aria-expanded={isMoveMenuOpen}
              onClick={() => setIsMoveMenuOpen((open) => !open)}
              title="Mover para…"
              aria-label="Mover para…"
            >
              {folderMoveIcon}
              <span className="notes-gallery__selection-label">
                Mover para…
              </span>
            </button>
            {isMoveMenuOpen && (
              <>
                <div
                  className="notes-gallery__move-backdrop"
                  onClick={() => setIsMoveMenuOpen(false)}
                />
                <div
                  className="notes-gallery__move-menu"
                  role="menu"
                  aria-label="Mover para"
                >
                  <div className="notes-gallery__move-heading">
                    Mover {pluralizeNotes(selectedNotes.length)} para
                  </div>
                  {moveTargets.map(({ folder, depth }) => {
                    const isCurrent =
                      (folder?.id ?? null) === currentFolderId &&
                      !isFavoritesView;
                    return (
                      <button
                        key={folder?.id ?? "root"}
                        type="button"
                        role="menuitem"
                        className="notes-gallery__move-item"
                        style={{ paddingLeft: `${0.75 + depth * 1.1}rem` }}
                        disabled={isCurrent}
                        onClick={() => moveSelectedNotes(folder?.id ?? null)}
                      >
                        {folder ? getFolderIcon(folder) : homeIcon}
                        <span>{folder ? folder.name : "Minhas notas"}</span>
                        {isCurrent && (
                          <span className="notes-gallery__move-here">aqui</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            className="notes-gallery__selection-button notes-gallery__selection-button--danger"
            onClick={deleteSelectedNotes}
            title="Excluir"
            aria-label="Excluir"
          >
            {TrashIcon}
            <span className="notes-gallery__selection-label">Excluir</span>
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
          title={ghostNote.title || UNTITLED}
          subtitle={`${
            ghostNote.folderId
              ? folderPaths.get(ghostNote.folderId) ?? "Minhas notas"
              : "Minhas notas"
          } · ${dayFormatter.format(ghostNote.updatedAt)}`}
          hint={getGhostHint()}
        />
      )}
      {ghostFolder && (
        <DragGhost
          ref={ghostRef}
          note={null}
          title={ghostFolder.name}
          subtitle={
            folderContents.get(ghostFolder.id)?.description ??
            describeContents(0, ghostFolder.noteCount)
          }
          hint={getGhostHint()}
        />
      )}

      {dialog}
      {isMapOpen && (
        <NotesMap
          theme={editorTheme}
          onOpenNote={onOpenNote}
          onClose={() => setIsMapOpen(false)}
        />
      )}
      {isSettingsOpen && (
        <SettingsDialog
          templates={templates}
          onClose={() => setIsSettingsOpen(false)}
          onImported={() => {
            clearSelection();
            refresh();
          }}
          onRestored={refresh}
        />
      )}
    </div>
  );
};
