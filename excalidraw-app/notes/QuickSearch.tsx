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

import { getDailyNoteTitle, isTodayQuery, toISODate } from "./dailyNotes";
import { calendarIcon, folderIcon, starIcon } from "./icons";
import { foldersApi, notesApi } from "./notesApi";
import { formatShortcut, useSearchShortcut } from "./searchShortcut";

import "./QuickSearch.scss";

import type { NoteSummary, SearchResult } from "./notesApi";

const UNTITLED = "Sem título";
const SEARCH_DEBOUNCE_MS = 120;
/** how long the panel takes to go away */
const CLOSE_DURATION_MS = 180;

const prefersReducedMotion = () =>
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** a row of the list: today's note (found by "hoje" or "today", offered for
 * creation if missing) or a note found by the search */
type Item =
  | { type: "today"; date: Date; note: NoteSummary | null }
  | { type: "result"; result: SearchResult };

const getItemKey = (item: Item) =>
  item.type === "today" ? "today" : item.result.id;

/**
 * Spotlight-like search across every note, by title and by the text written
 * in the drawings: mouse or arrow keys to pick a note, Enter to open it.
 */
export const QuickSearch = ({
  theme,
  initialQuery = "",
  onOpenNote,
  onClose,
}: {
  theme: "light" | "dark";
  /** e.g. the title of a link pointing to several notes */
  initialQuery?: string;
  onOpenNote: (note: NoteSummary) => void;
  onClose: () => void;
}) => {
  const searchShortcut = formatShortcut(useSearchShortcut());
  const [query, setQuery] = useState(initialQuery);
  const [items, setItems] = useState<Item[] | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [folderNames, setFolderNames] = useState<Map<string, string>>(
    () => new Map(),
  );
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

  useEffect(() => {
    foldersApi
      .list()
      .then((folders) =>
        setFolderNames(
          new Map(folders.map((folder) => [folder.id, folder.name])),
        ),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const date = new Date();
      Promise.all([
        notesApi.search(query, { signal: controller.signal }),
        isTodayQuery(query)
          ? notesApi
              .findDaily(toISODate(date), { signal: controller.signal })
              .then((note) => ({ date, note }))
          : null,
      ])
        .then(([results, today]) => {
          setItems([
            ...(today ? [{ type: "today" as const, ...today }] : []),
            ...results
              .filter((result) => result.id !== today?.note?.id)
              .map((result): Item => ({ type: "result", result })),
          ]);
          setActiveIndex(0);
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
  }, [query]);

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

  const [isCreatingDaily, setIsCreatingDaily] = useState(false);

  const open = (item: Item | undefined) => {
    if (item?.type === "result") {
      openNote(item.result);
    } else if (item?.note) {
      openNote(item.note);
    } else if (item && !isCreatingDaily) {
      // a daily note like the gallery's "Nota de hoje": in "Notas Diárias"
      setIsCreatingDaily(true);
      notesApi
        .daily(toISODate(item.date), getDailyNoteTitle(item.date))
        .then(openNote)
        .catch((error) => {
          console.error("Failed to create today's note", error);
          setIsCreatingDaily(false);
        });
    }
  };

  const hasToday = items?.[0]?.type === "today";

  const describe = useMemo(
    () => (result: SearchResult) =>
      result.matchedIn === "content" && result.snippet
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
        {/* soft colors drifting behind the glass */}
        <div className="quick-search__aurora" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <div className="quick-search__glass">
          <label className="quick-search__input">
            {searchIcon}
            <input
              autoFocus
              value={query}
              placeholder="Buscar notas por título ou conteúdo"
              aria-label="Buscar notas por título ou conteúdo"
              role="combobox"
              aria-expanded={!!items?.length}
              aria-controls="quick-search-results"
              aria-activedescendant={
                items?.length ? `quick-search-result-${activeIndex}` : undefined
              }
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                const count = items?.length ?? 0;
                if (event.key === "ArrowDown" && count) {
                  setActiveIndex((index) => (index + 1) % count);
                } else if (event.key === "ArrowUp" && count) {
                  setActiveIndex((index) => (index - 1 + count) % count);
                } else if (event.key === "Enter") {
                  open(items?.[activeIndex]);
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
                ? `Nenhuma nota encontrada para "${query.trim()}".`
                : "Nenhuma nota ainda."}
            </p>
          ) : (
            <ul
              ref={listRef}
              id="quick-search-results"
              className="quick-search__results"
              role="listbox"
              aria-label={query.trim() ? "Resultados" : "Notas recentes"}
            >
              <li
                ref={selectionRef}
                className="quick-search__selection"
                role="presentation"
                aria-hidden="true"
              />
              {hasToday && (
                <li className="quick-search__section" role="presentation">
                  Nota diária
                </li>
              )}
              {items?.map((item, index) => (
                <Fragment key={getItemKey(item)}>
                  {item.type === "result" &&
                    (!query.trim() || hasToday) &&
                    (index === 0 || items[index - 1].type === "today") && (
                      <li className="quick-search__section" role="presentation">
                        {query.trim() ? "Notas" : "Recentes"}
                      </li>
                    )}
                  <li
                    id={`quick-search-result-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={clsx("quick-search__result", {
                      "quick-search__result--active": index === activeIndex,
                    })}
                    onPointerMove={() => setActiveIndex(index)}
                    onClick={() => open(item)}
                  >
                    {item.type === "today" ? (
                      <TodayRow
                        date={item.date}
                        note={item.note}
                        isCreating={isCreatingDaily}
                      />
                    ) : (
                      <ResultRow
                        result={item.result}
                        detail={describe(item.result)}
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
              <kbd>Enter</kbd> abrir
            </span>
            <span>
              <kbd>{searchShortcut}</kbd> buscar de qualquer lugar
            </span>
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

const ResultRow = ({
  result,
  detail,
}: {
  result: SearchResult;
  detail: string;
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
        {result.matchedIn !== "content" && folderIcon}
        {detail}
      </span>
    </span>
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
