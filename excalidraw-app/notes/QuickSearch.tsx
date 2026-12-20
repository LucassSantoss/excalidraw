import { isDarwin } from "@excalidraw/common";
import { searchIcon } from "@excalidraw/excalidraw/components/icons";
import clsx from "clsx";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  describeAttachment,
  setOpenedAtAttachment,
  splitByQuery,
} from "./attachmentSearch";
import { getDailyNoteTitle, isTodayQuery, toISODate } from "./dailyNotes";
import { getOrCreateDailyNote } from "./noteTemplates";
import {
  describeFolderContent,
  findFolders,
  getSearchFolders,
  normalizeForSearch,
} from "./folderSearch";
import {
  calendarIcon,
  cardIcon,
  chevronRightIcon,
  folderIcon,
  galleryIcon,
  pdfIcon,
  plusIcon,
  starIcon,
  templateIcon,
} from "./icons";
import { foldersApi, getFolderPaths, notesApi } from "./notesApi";
import { formatShortcut, useSearchShortcut } from "./searchShortcut";

import "./QuickSearch.scss";

import type { SearchFolder } from "./folderSearch";
import type { NoteSummary, SearchResult } from "./notesApi";

const UNTITLED = "Sem título";
const SEARCH_DEBOUNCE_MS = 120;
/** how long the panel takes to go away */
const CLOSE_DURATION_MS = 180;

const prefersReducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** a row of the list: today's note (found by "hoje" or "today", offered for
 * creation if missing), a folder, a note found by the search, in a folder
 * opened in the search, the way to open it in the gallery, or, last, a new
 * note named after what was typed (when no note has that title) */
type Item =
  | { type: "today"; date: Date; note: NoteSummary | null }
  | { type: "gallery"; folder: SearchFolder }
  | { type: "folder"; folder: SearchFolder }
  | { type: "result"; result: SearchResult }
  | { type: "create"; title: string };

const getItemKey = (item: Item) =>
  item.type === "create"
    ? "create"
    : item.type === "today"
    ? "today"
    : item.type === "gallery"
    ? `gallery:${item.folder.id}`
    : item.type === "folder"
    ? `folder:${item.folder.id}`
    : item.result.id;

/** a folder opened in the search, and what was typed before opening it */
type Scope = { folder: SearchFolder; query: string };

const getFolderIcon = (folder: SearchFolder) =>
  folder.kind === "daily"
    ? calendarIcon
    : folder.kind === "favorites"
    ? starIcon
    : folder.kind === "templates"
    ? templateIcon
    : folderIcon;

const SECTION_TITLES: Record<Item["type"], string | null> = {
  today: "Nota diária",
  gallery: null,
  folder: "Pastas",
  result: "Notas",
  create: null,
};

/** the longest title a note created from the search gets */
const MAX_CREATED_TITLE_LENGTH = 120;

/**
 * where a note created from the search goes: `folder`, unless it's
 * "Notas Diárias" (daily notes only) or "Favoritas" (the note is starred in
 * "Minhas notas" instead)
 */
const getCreateTarget = (folder: SearchFolder | undefined) => ({
  folderId:
    folder && folder.kind !== "daily" && folder.kind !== "favorites"
      ? folder.id
      : null,
  isFavorite: folder?.kind === "favorites",
});

/**
 * Spotlight-like search across every note, by title and by the text written
 * in the drawings, and the folders by name: mouse or arrow keys to pick one,
 * Enter to open it (a folder opens in the gallery). Tab (or →) opens the
 * folder picked within the search, to see and search what's inside;
 * Backspace (or ⇧Tab) goes back up.
 */
export const QuickSearch = ({
  theme,
  initialQuery = "",
  folderId = null,
  onOpenNote,
  onOpenFolder,
  onClose,
}: {
  theme: "light" | "dark";
  /** the gallery's folder: where a note created from the search goes (a
   * folder opened in the search wins) */
  folderId?: string | null;
  /** e.g. the title of a link pointing to several notes */
  initialQuery?: string;
  onOpenNote: (note: NoteSummary) => void;
  /** shows the folder in the gallery */
  onOpenFolder: (folderId: string) => void;
  onClose: () => void;
}) => {
  const searchShortcut = formatShortcut(useSearchShortcut());
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState<Item[] | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [folderNames, setFolderNames] = useState<Map<string, string>>(
    () => new Map(),
  );
  // the folders opened in the search, from the outermost
  const [scopes, setScopes] = useState<Scope[]>([]);
  const scope = scopes[scopes.length - 1]?.folder ?? null;
  // every folder, read once (`null`: not yet)
  const foldersRef = useRef<Promise<SearchFolder[]> | null>(null);
  const [searchFolders, setSearchFolders] = useState<SearchFolder[]>([]);
  // after going in or out of a folder: the rows slide in from that side, and
  // the folder left is picked again
  const transitionRef = useRef<{
    direction: 1 | -1;
    activeKey?: string;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<HTMLLIElement>(null);
  const hasShownResultsRef = useRef(false);
  const isClosingRef = useRef(false);

  // like Spotlight: the panel goes up and fades, then it's gone
  const close = () => {
    const panel = panelRef.current;
    const root = rootRef.current;
    if (isClosingRef.current) {
      return;
    }
    if (!panel || !root || prefersReducedMotion()) {
      onClose();
      return;
    }
    isClosingRef.current = true;
    root.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: CLOSE_DURATION_MS + 20,
      fill: "forwards",
    });
    panel.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateY(-6px) scale(.96)" },
      ],
      {
        duration: CLOSE_DURATION_MS,
        easing: "cubic-bezier(.4,0,1,1)",
        fill: "forwards",
      },
    ).onfinish = onClose;
  };

  const loadFolders = () => {
    if (!foldersRef.current) {
      foldersRef.current = Promise.all([foldersApi.list(), notesApi.list()])
        .then(([folders, notes]) => {
          setFolderNames(getFolderPaths(folders));
          const searchFolders = getSearchFolders(folders, notes);
          setSearchFolders(searchFolders);
          return searchFolders;
        })
        .catch((error) => {
          console.error("Failed to load the folders", error);
          return [];
        });
    }
    return foldersRef.current;
  };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const hasQuery = !!query.trim();
    const timer = window.setTimeout(() => {
      const date = new Date();
      Promise.all([
        // in a folder, with nothing typed: the notes right inside it (those
        // of its folders are a Tab away), most recent first
        scope && !hasQuery
          ? notesApi.list().then((notes) =>
              notes
                .filter((note) =>
                  scope.kind === "favorites"
                    ? note.isFavorite
                    : note.folderId === scope.id,
                )
                .sort((a, b) => b.updatedAt - a.updatedAt)
                .map(
                  (note): SearchResult => ({
                    ...note,
                    matchedIn: null,
                    snippet: null,
                  }),
                ),
            )
          : notesApi.search(query, { signal }, scope?.id),
        !scope && isTodayQuery(query)
          ? notesApi
              .findDaily(toISODate(date), { signal })
              .then((note) => ({ date, note }))
          : null,
        loadFolders(),
      ])
        .then(([results, today, folders]) => {
          if (signal.aborted) {
            return;
          }
          const nextItems: Item[] = [
            ...(scope && !hasQuery
              ? [{ type: "gallery" as const, folder: scope }]
              : []),
            ...(today ? [{ type: "today" as const, ...today }] : []),
            ...findFolders(folders, query, scope?.id ?? null).map(
              (folder): Item => ({ type: "folder", folder }),
            ),
            ...results
              .filter((result) => result.id !== today?.note?.id)
              .map((result): Item => ({ type: "result", result })),
          ];
          // what was typed isn't the title of a note yet: offer to create it
          const title = query.trim().slice(0, MAX_CREATED_TITLE_LENGTH);
          if (
            title &&
            !results.some(
              (result) =>
                normalizeForSearch(result.title) === normalizeForSearch(title),
            )
          ) {
            nextItems.push({ type: "create", title });
          }
          setItems(nextItems);
          const activeKey = transitionRef.current?.activeKey;
          const activeIndex = activeKey
            ? nextItems.findIndex((item) => getItemKey(item) === activeKey)
            : -1;
          // in a folder, the first of what's inside rather than "open in the
          // gallery" (Enter would leave the search)
          setActiveIndex(
            activeIndex >= 0
              ? activeIndex
              : nextItems[0]?.type === "gallery" && nextItems.length > 1
              ? 1
              : 0,
          );
        })
        .catch((error) => {
          if (error.name !== "AbortError") {
            console.error("Failed to search notes", error);
            setItems([]);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, scope]);

  // going in or out of a folder: the rows slide in from that side
  useLayoutEffect(() => {
    const transition = transitionRef.current;
    const list = listRef.current;
    if (!transition || !items) {
      return;
    }
    transitionRef.current = null;
    if (!list || prefersReducedMotion()) {
      return;
    }
    list
      .querySelectorAll<HTMLElement>(
        ".quick-search__result, .quick-search__section",
      )
      .forEach((row, index) =>
        row.animate(
          [
            {
              opacity: 0,
              transform: `translateX(${transition.direction * 18}px)`,
            },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 260,
            delay: Math.min(index, 8) * 18,
            easing: "cubic-bezier(.2,.8,.2,1)",
            fill: "backwards",
          },
        ),
      );
  }, [items]);

  /** opens the folder within the search: what's inside, searchable */
  const enterFolder = (folder: SearchFolder) => {
    transitionRef.current = { direction: 1 };
    setScopes((scopes) => [...scopes, { folder, query }]);
    setQuery("");
    inputRef.current?.focus();
  };

  /** back to the folder above, or out of the folders (`all`), with what was
   * typed before going in */
  const leaveFolder = (all = false) => {
    const left = all ? scopes[0] : scopes[scopes.length - 1];
    if (!left) {
      return;
    }
    transitionRef.current = {
      direction: -1,
      activeKey: `folder:${left.folder.id}`,
    };
    setScopes((scopes) => (all ? [] : scopes.slice(0, -1)));
    setQuery(left.query);
    inputRef.current?.focus();
  };

  // the first results unfold below the bar, one row after the other
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!items?.length || !list || hasShownResultsRef.current) {
      return;
    }
    hasShownResultsRef.current = true;
    if (prefersReducedMotion()) {
      return;
    }
    list.animate(
      [
        { height: "0px", opacity: 0 },
        { height: `${list.offsetHeight}px`, opacity: 1 },
      ],
      { duration: 380, easing: "cubic-bezier(.2,.85,.2,1)", fill: "backwards" },
    );
    list
      .querySelectorAll<HTMLElement>(".quick-search__result")
      .forEach((row, index) =>
        row.animate(
          [
            { opacity: 0, transform: "translateY(7px)" },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 300,
            delay: 40 + Math.min(index, 10) * 32,
            easing: "cubic-bezier(.2,.8,.2,1)",
            fill: "backwards",
          },
        ),
      );
  }, [items]);

  // the highlight slides to the note picked
  useLayoutEffect(() => {
    const selection = selectionRef.current;
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${activeIndex}"]`,
    );
    if (!selection) {
      return;
    }
    if (!row) {
      selection.style.opacity = "0";
      return;
    }
    // jumps there when the results change, slides with the keys or mouse
    const isFirst = selection.style.opacity !== "1";
    if (isFirst) {
      selection.style.transition = "none";
    }
    selection.style.opacity = "1";
    selection.style.top = `${row.offsetTop}px`;
    selection.style.height = `${row.offsetHeight}px`;
    if (isFirst) {
      void selection.offsetTop;
      selection.style.transition = "";
    }
  }, [activeIndex, items]);

  // keeps the note picked with the keyboard in view
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const openNote = (note: NoteSummary) => {
    isClosingRef.current = true;
    onClose();
    onOpenNote(note);
  };

  const openFolder = (folder: SearchFolder) => {
    isClosingRef.current = true;
    onClose();
    onOpenFolder(folder.id);
  };

  const [isCreatingDaily, setIsCreatingDaily] = useState(false);
  const [isCreatingNote, setIsCreatingNote] = useState(false);

  const createTargetFolder = searchFolders.find(
    (folder) => folder.id === (scope?.id ?? folderId),
  );

  const createNote = async (title: string) => {
    const folders = await loadFolders();
    const target = getCreateTarget(
      folders.find((folder) => folder.id === (scope?.id ?? folderId)),
    );
    const note = await notesApi.create(title, target.folderId);
    return target.isFavorite ? notesApi.setFavorite(note.id, true) : note;
  };

  const open = (item: Item | undefined) => {
    if (item?.type === "create") {
      if (!isCreatingNote) {
        setIsCreatingNote(true);
        createNote(item.title)
          .then(openNote)
          .catch((error) => {
            console.error("Failed to create the note", error);
            setIsCreatingNote(false);
          });
      }
      return;
    }
    if (item?.type === "result") {
      if (item.result.matchedIn === "attachment" && item.result.attachment) {
        // opens it at the card or PDF page where it was found
        setOpenedAtAttachment(item.result.id, item.result.attachment);
      }
      openNote(item.result);
    } else if (item?.type === "folder" || item?.type === "gallery") {
      openFolder(item.folder);
    } else if (item?.note) {
      openNote(item.note);
    } else if (item && !isCreatingDaily) {
      // a daily note like the gallery's "Nota de hoje": in "Notas Diárias"
      setIsCreatingDaily(true);
      getOrCreateDailyNote(item.date)
        .then(openNote)
        .catch((error) => {
          console.error("Failed to create today's note", error);
          setIsCreatingDaily(false);
        });
    }
  };

  const activeItem = items?.[activeIndex];
  const hasFolders = !!items?.some((item) => item.type === "folder");
  const scopePath = scopes.length
    ? scope!.parentPath
      ? `${scope!.parentPath} › `
      : ""
    : "";

  const describe = useMemo(
    () => (result: SearchResult) =>
      (result.matchedIn === "content" || result.matchedIn === "attachment") &&
      result.snippet
        ? result.snippet
        : result.folderId
        ? folderNames.get(result.folderId) ?? ""
        : "Minhas notas",
    [folderNames],
  );

  return (
    <div
      ref={rootRef}
      className={clsx("quick-search", {
        "quick-search--dark": theme === "dark",
      })}
      onPointerDown={(event) => {
        // a click outside the panel closes it
        if (event.target === event.currentTarget) {
          close();
        }
      }}
    >
      <div
        ref={panelRef}
        className="quick-search__panel"
        role="dialog"
        aria-modal="true"
        aria-label="Buscar notas"
      >
        <div className="quick-search__glass">
          <label className="quick-search__input">
            {searchIcon}
            {scope && (
              <span
                key={scope.id}
                className="quick-search__scope"
                title={`Buscando em ${scope.path}`}
              >
                {getFolderIcon(scope)}
                {scopePath && (
                  <span className="quick-search__scope-path">{scopePath}</span>
                )}
                <span className="quick-search__scope-name">{scope.name}</span>
                <button
                  type="button"
                  className="quick-search__scope-close"
                  aria-label="Buscar em todas as notas"
                  title="Buscar em todas as notas"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.preventDefault();
                    leaveFolder(true);
                  }}
                >
                  ×
                </button>
              </span>
            )}
            <input
              ref={inputRef}
              autoFocus
              value={query}
              placeholder={
                scope
                  ? `Buscar em "${scope.name}"`
                  : "Buscar notas e pastas por nome ou conteúdo"
              }
              aria-label={
                scope
                  ? `Buscar em ${scope.path}`
                  : "Buscar notas e pastas por nome ou conteúdo"
              }
              role="combobox"
              aria-expanded={!!items?.length}
              aria-controls="quick-search-results"
              aria-activedescendant={
                items?.length ? `quick-search-result-${activeIndex}` : undefined
              }
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                const count = items?.length ?? 0;
                const input = event.currentTarget;
                const isCaretAtEnd =
                  input.selectionStart === input.value.length &&
                  input.selectionEnd === input.value.length;
                if (event.key === "ArrowDown" && count) {
                  setActiveIndex((index) => (index + 1) % count);
                } else if (event.key === "ArrowUp" && count) {
                  setActiveIndex((index) => (index - 1 + count) % count);
                } else if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  scope
                ) {
                  // the folder being searched, in the gallery
                  openFolder(scope);
                } else if (event.key === "Enter") {
                  open(activeItem);
                } else if (
                  activeItem?.type === "folder" &&
                  ((event.key === "Tab" && !event.shiftKey) ||
                    (event.key === "ArrowRight" && isCaretAtEnd))
                ) {
                  enterFolder(activeItem.folder);
                } else if (
                  scope &&
                  ((event.key === "Tab" && event.shiftKey) ||
                    (event.key === "Backspace" && !input.value))
                ) {
                  leaveFolder();
                } else if (event.key === "Tab") {
                  // stays in the search
                } else if (event.key === "Escape") {
                  close();
                } else {
                  return;
                }
                event.preventDefault();
                // not for the editor's own shortcuts
                event.stopPropagation();
              }}
            />
            <kbd className="quick-search__kbd">esc</kbd>
          </label>

          {items && !items.length ? (
            <p className="quick-search__empty">
              {query.trim()
                ? scope
                  ? `Nada encontrado em "${scope.name}" para "${query.trim()}".`
                  : `Nenhuma nota ou pasta encontrada para "${query.trim()}".`
                : "Nenhuma nota ainda."}
            </p>
          ) : (
            <ul
              ref={listRef}
              id="quick-search-results"
              className="quick-search__results"
              role="listbox"
              aria-label={
                query.trim() || scope ? "Resultados" : "Notas recentes"
              }
            >
              <li
                ref={selectionRef}
                className="quick-search__selection"
                role="presentation"
                aria-hidden="true"
              />
              {items?.map((item, index) => (
                <Fragment key={getItemKey(item)}>
                  {SECTION_TITLES[item.type] &&
                    item.type !== items[index - 1]?.type &&
                    // the notes alone, when typing: no title needed
                    !(
                      item.type === "result" &&
                      query.trim() &&
                      items.every(
                        (other) =>
                          other.type === "result" || other.type === "gallery",
                      )
                    ) && (
                      <li className="quick-search__section" role="presentation">
                        {item.type === "result" && !query.trim() && !scope
                          ? "Recentes"
                          : SECTION_TITLES[item.type]}
                      </li>
                    )}
                  <li
                    id={`quick-search-result-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={clsx("quick-search__result", {
                      "quick-search__result--active": index === activeIndex,
                      "quick-search__result--folder": item.type === "folder",
                    })}
                    onPointerMove={() => setActiveIndex(index)}
                    onClick={() => open(item)}
                  >
                    {item.type === "create" ? (
                      <CreateRow
                        title={item.title}
                        where={describeCreateTarget(
                          createTargetFolder,
                          folderNames,
                        )}
                        isCreating={isCreatingNote}
                      />
                    ) : item.type === "today" ? (
                      <TodayRow
                        date={item.date}
                        note={item.note}
                        isCreating={isCreatingDaily}
                      />
                    ) : item.type === "gallery" ? (
                      <GalleryRow folder={item.folder} />
                    ) : item.type === "folder" ? (
                      <FolderRow
                        folder={item.folder}
                        onEnter={() => enterFolder(item.folder)}
                      />
                    ) : (
                      <ResultRow
                        result={item.result}
                        detail={describe(item.result)}
                        query={query}
                      />
                    )}
                  </li>
                </Fragment>
              ))}
            </ul>
          )}

          <div className="quick-search__footer" aria-hidden="true">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> navegar
            </span>
            <span>
              <kbd>Enter</kbd>{" "}
              {activeItem?.type === "folder" || activeItem?.type === "gallery"
                ? "abrir na galeria"
                : activeItem?.type === "create"
                ? "criar"
                : "abrir"}
            </span>
            {hasFolders && (
              <span>
                <kbd>Tab</kbd> ver dentro
              </span>
            )}
            {scope ? (
              <span>
                <kbd>⌫</kbd> voltar
              </span>
            ) : (
              <span>
                <kbd>{searchShortcut}</kbd> buscar de qualquer lugar
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const Thumbnail = ({ note }: { note: NoteSummary | null }) => (
  <span className="quick-search__thumbnail">
    {note?.hasThumbnail ? (
      <img
        src={notesApi.thumbnailURL(note)}
        alt=""
        loading="lazy"
        draggable={false}
      />
    ) : (
      !note && calendarIcon
    )}
  </span>
);

const Highlighted = ({ text, query }: { text: string; query: string }) => (
  <span className="quick-search__snippet">
    {splitByQuery(text, query).map((part, index) =>
      part.match ? <mark key={index}>{part.text}</mark> : part.text,
    )}
  </span>
);

const ResultRow = ({
  result,
  detail,
  query,
}: {
  result: SearchResult;
  detail: string;
  query: string;
}) => (
  <>
    <Thumbnail note={result} />
    <span className="quick-search__text">
      <span
        className={clsx("quick-search__title", {
          "quick-search__title--untitled": !result.title,
        })}
      >
        {result.title || UNTITLED}
        {result.isFavorite && (
          <span className="quick-search__favorite" title="Favorita">
            {starIcon}
          </span>
        )}
      </span>
      <span className="quick-search__detail">
        {result.matchedIn === "attachment" && result.attachment ? (
          <>
            <span
              className={clsx(
                "quick-search__source",
                `quick-search__source--${result.attachment.kind}`,
              )}
            >
              {result.attachment.kind === "pdf" ? pdfIcon : cardIcon}
              {describeAttachment(result.attachment)}
            </span>
            {result.snippet && <Highlighted text={detail} query={query} />}
          </>
        ) : result.matchedIn === "content" && result.snippet ? (
          <Highlighted text={detail} query={query} />
        ) : (
          <>
            {folderIcon}
            {detail}
          </>
        )}
      </span>
    </span>
  </>
);

/** a folder, with its most recent notes peeking out */
const FolderTile = ({ folder }: { folder: SearchFolder }) => (
  <span
    className={clsx("quick-search__folder-tile", {
      [`quick-search__folder-tile--${folder.kind}`]: folder.kind,
    })}
  >
    {folder.previews.map((note) => (
      <span key={note.id} className="quick-search__folder-paper">
        <img
          src={notesApi.thumbnailURL(note)}
          alt=""
          loading="lazy"
          draggable={false}
        />
      </span>
    ))}
    <span className="quick-search__folder-front">{getFolderIcon(folder)}</span>
  </span>
);

const FolderRow = ({
  folder,
  onEnter,
}: {
  folder: SearchFolder;
  onEnter: () => void;
}) => (
  <>
    <FolderTile folder={folder} />
    <span className="quick-search__text">
      <span className="quick-search__title">{folder.name}</span>
      <span className="quick-search__detail">
        {folder.parentPath || "Minhas notas"} · {describeFolderContent(folder)}
      </span>
    </span>
    <button
      type="button"
      tabIndex={-1}
      className="quick-search__enter"
      aria-label={`Ver o que tem em "${folder.name}"`}
      title="Ver o que tem dentro (Tab)"
      onPointerDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onEnter();
      }}
    >
      {chevronRightIcon}
    </button>
  </>
);

/** in a folder opened in the search: shows it in the gallery */
const GalleryRow = ({ folder }: { folder: SearchFolder }) => (
  <>
    <span className="quick-search__thumbnail quick-search__thumbnail--icon">
      {galleryIcon}
    </span>
    <span className="quick-search__text">
      <span className="quick-search__title">
        {`Abrir "${folder.name}" na galeria`}
      </span>
      <span className="quick-search__detail">
        {folder.path} · {describeFolderContent(folder)}
      </span>
    </span>
    <kbd className="quick-search__hint">
      {isDarwin ? "⌘ Enter" : "Ctrl+Enter"}
    </kbd>
  </>
);

/** e.g. "em Faculdade › Criptografia", "em Minhas notas, com estrela" */
const describeCreateTarget = (
  folder: SearchFolder | undefined,
  folderNames: Map<string, string>,
) => {
  const target = getCreateTarget(folder);
  return target.folderId
    ? `em ${folderNames.get(target.folderId) ?? folder?.name}`
    : target.isFavorite
    ? "em Minhas notas, com estrela"
    : "em Minhas notas";
};

/** a new note named after what was typed */
const CreateRow = ({
  title,
  where,
  isCreating,
}: {
  title: string;
  where: string;
  isCreating: boolean;
}) => (
  <>
    <span className="quick-search__thumbnail quick-search__thumbnail--icon quick-search__thumbnail--create">
      {plusIcon}
    </span>
    <span className="quick-search__text">
      <span className="quick-search__title">
        {isCreating ? "Criando…" : `Criar nota "${title}"`}
      </span>
      <span className="quick-search__detail">
        {folderIcon}
        {where}
      </span>
    </span>
    <span className="quick-search__badge">Nova</span>
  </>
);

/** today's note, or the option to create it when missing */
const TodayRow = ({
  date,
  note,
  isCreating,
}: {
  date: Date;
  note: NoteSummary | null;
  isCreating: boolean;
}) => (
  <>
    <Thumbnail note={note} />
    <span className="quick-search__text">
      <span className="quick-search__title">
        {note
          ? note.title || UNTITLED
          : isCreating
          ? "Criando a nota de hoje…"
          : "Criar a nota de hoje"}
      </span>
      <span className="quick-search__detail">
        {calendarIcon}
        {note ? "Nota de hoje · Notas Diárias" : getDailyNoteTitle(date)}
      </span>
    </span>
    {!note && <span className="quick-search__badge">Nova</span>}
  </>
);
