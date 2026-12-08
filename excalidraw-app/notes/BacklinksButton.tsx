import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  describeBacklinkTime,
  getFirstUnopenedIndex,
  groupBacklinks,
  markBacklinkOpened,
  setOpenedFromBacklinks,
  wasBacklinkOpened,
} from "./backlinks";
import {
  isBacklinksShortcutEvent,
  useBacklinksShortcut,
} from "./backlinksShortcut";
import { backlinkIcon, calendarIcon, noteIcon } from "./icons";
import {
  formatNavigationShortcut,
  useNavigationShortcut,
} from "./navigationShortcuts";
import { noteLinkStore } from "./noteLinks";
import { foldersApi, notesApi } from "./notesApi";
import {
  formatShortcut,
  isRecordingShortcut,
  SHORTCUT_RECORDER_ATTRIBUTE,
} from "./searchShortcut";

import "./BacklinksButton.scss";

import type { ReactNode } from "react";

import type { NoteLinkTarget } from "./noteLinks";
import type { Backlink } from "./notesApi";

/** a dialog (renaming, confirming, the settings…) waits for an answer */
const isDialogOpen = () => !!document.querySelector("dialog[open]");

/**
 * The notes that mention the open note with `@` (see `backlinks.ts`): a
 * button inside the title field ("↩ 2", hidden while none does) opens the
 * list, and so does ⇧⌘B (or the shortcut chosen in the settings), which also
 * says when none does. ↑ ↓ and Enter pick one; going back returns here.
 */
export const BacklinksButton = ({
  noteId,
  title,
  onOpenNote,
  children,
}: {
  noteId: string;
  /** the open note's title, for the empty list and the toast */
  title: string;
  /** opens a note (saving this one first) */
  onOpenNote: (note: NoteLinkTarget) => void;
  /** the title field */
  children: ReactNode;
}) => {
  const [backlinks, setBacklinks] = useState<Backlink[] | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [folderNames, setFolderNames] = useState<Map<string, string>>(
    () => new Map(),
  );
  const shortcut = useBacklinksShortcut();
  const backShortcut = useNavigationShortcut("back");
  const wrapperRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // fetched when the note opens, when the list opens, when notes were
  // renamed or created and when coming back to the app (they may have
  // changed elsewhere)
  const latestLoad = useRef<AbortController | null>(null);
  const load = useCallback(() => {
    latestLoad.current?.abort();
    const controller = new AbortController();
    latestLoad.current = controller;
    return notesApi
      .backlinks(noteId, { signal: controller.signal })
      .then((backlinks) => {
        if (!controller.signal.aborted) {
          setBacklinks(backlinks);
        }
        return backlinks;
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          console.error("Failed to load the notes mentioning this one", error);
        }
        return null;
      });
  }, [noteId]);

  useEffect(() => {
    setBacklinks(null);
    setIsOpen(false);
    load();
    const unsubscribe = noteLinkStore.subscribe(() => {
      load();
    });
    const onFocus = () => {
      load();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      latestLoad.current?.abort();
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const open = useCallback(() => {
    setIsOpen(true);
    setActiveIndex(backlinks ? getFirstUnopenedIndex(noteId, backlinks) : 0);
    load().then((latest) => {
      if (latest && isOpenRef.current) {
        setActiveIndex(getFirstUnopenedIndex(noteId, latest));
      }
    });
    foldersApi
      .list()
      .then((folders) =>
        setFolderNames(
          new Map(folders.map((folder) => [folder.id, folder.name])),
        ),
      )
      .catch(() => {
        // the list works without the folders' names
      });
  }, [backlinks, load, noteId]);

  const close = useCallback(() => setIsOpen(false), []);

  // the shortcut opens and closes the list. Captured before the editor
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !isBacklinksShortcutEvent(event) ||
        isRecordingShortcut() ||
        isDialogOpen() ||
        (event.target as Element | null)?.closest?.(
          `[${SHORTCUT_RECORDER_ATTRIBUTE}]`,
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        if (isOpenRef.current) {
          close();
        } else {
          open();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, close]);

  // a click elsewhere closes the list
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        close();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    return () =>
      window.removeEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
  }, [isOpen, close]);

  const openBacklink = useCallback(
    (backlink: Backlink) => {
      markBacklinkOpened(noteId, backlink.id);
      setOpenedFromBacklinks(backlink.id, title || "Sem título");
      setIsOpen(false);
      onOpenNote(backlink);
    },
    [noteId, title, onOpenNote],
  );

  // the list's keys, before the editor gets them (its own handling of the
  // arrows moves the selected shapes)
  const keyState = useRef({ backlinks, activeIndex, openBacklink, close });
  keyState.current = { backlinks, activeIndex, openBacklink, close };
  useEffect(() => {
    const popover = popoverRef.current;
    if (!isOpen || !popover) {
      return;
    }
    popover.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      const { backlinks, activeIndex, openBacklink, close } = keyState.current;
      const count = backlinks?.length ?? 0;
      const move = (index: number) => {
        event.preventDefault();
        setActiveIndex(Math.max(0, Math.min(count - 1, index)));
      };
      if (event.key === "ArrowDown") {
        move(activeIndex + 1);
      } else if (event.key === "ArrowUp") {
        move(activeIndex - 1);
      } else if (event.key === "Home") {
        move(0);
      } else if (event.key === "End") {
        move(count - 1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const backlink = backlinks?.[activeIndex];
        if (backlink) {
          openBacklink(backlink);
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else {
        return;
      }
      event.stopPropagation();
    };
    popover.addEventListener("keydown", onKeyDown);
    return () => popover.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  // the selected note stays in view
  useEffect(() => {
    popoverRef.current
      ?.querySelector(".backlinks__item--active")
      ?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, isOpen, backlinks]);

  const count = backlinks?.length ?? 0;
  const shortcutLabel = formatShortcut(shortcut);
  const describeCount = (count: number) =>
    count === 1 ? "1 nota" : `${count} notas`;

  const renderItem = (backlink: Backlink, index: number) => {
    const folder =
      !backlink.dailyDate && backlink.folderId
        ? folderNames.get(backlink.folderId)
        : null;
    return (
      <li
        key={backlink.id}
        id={`backlink-${backlink.id}`}
        role="option"
        aria-selected={index === activeIndex}
        className={clsx("backlinks__item", {
          "backlinks__item--active": index === activeIndex,
        })}
        onPointerMove={() => setActiveIndex(index)}
        onClick={() => openBacklink(backlink)}
      >
        <span className="backlinks__icon">
          {backlink.dailyDate ? calendarIcon : noteIcon}
        </span>
        <span className="backlinks__title">
          <span className="backlinks__title-text">
            {backlink.title || "Sem título"}
          </span>
          {wasBacklinkOpened(noteId, backlink.id) && (
            <span className="backlinks__tag">já aberta</span>
          )}
          {backlink.ambiguous && (
            <span
              className="backlinks__tag backlinks__tag--warning"
              title="Outra nota tem o mesmo título: este @ pode ser dela. Escolha a nota nas sugestões do @ para ligar a esta."
            >
              título repetido
            </span>
          )}
        </span>
        <span className="backlinks__when">
          {backlink.mentions > 1 && `${backlink.mentions}× · `}
          {describeBacklinkTime(backlink)}
        </span>
        <span className="backlinks__snippet">
          {backlink.snippet.before}
          <mark>{backlink.snippet.mention}</mark>
          {backlink.snippet.after}
          {folder && <span className="backlinks__folder"> · {folder}</span>}
        </span>
      </li>
    );
  };

  const { daily, others } = groupBacklinks(backlinks ?? []);

  return (
    <div
      ref={wrapperRef}
      className={clsx("backlinks", { "backlinks--visible": count > 0 })}
    >
      {children}
      {count > 0 && (
        <button
          type="button"
          className={clsx("backlinks__button", {
            "backlinks__button--open": isOpen,
          })}
          onClick={() => (isOpen ? close() : open())}
          title={`Citada em ${describeCount(count)} (${shortcutLabel})`}
          aria-label={`Notas que citam esta: ${count}`}
          aria-expanded={isOpen}
        >
          {backlinkIcon}
          <span>{count}</span>
        </button>
      )}
      {isOpen && (
        <div
          ref={popoverRef}
          className="backlinks__popover"
          role="dialog"
          aria-label="Notas que citam esta"
          tabIndex={-1}
        >
          {backlinks === null ? (
            <p className="backlinks__empty">Procurando…</p>
          ) : count === 0 ? (
            <>
              <div className="backlinks__head">
                <h3>Nenhuma nota cita esta ainda</h3>
              </div>
              <p className="backlinks__empty">
                Para citar, escreva <code>@{title || "Sem título"}</code> em
                outra nota.
              </p>
            </>
          ) : (
            <>
              <div className="backlinks__head">
                <h3>Citada em {describeCount(count)}</h3>
                <kbd>{shortcutLabel}</kbd>
              </div>
              <ul
                className="backlinks__list"
                role="listbox"
                tabIndex={-1}
                aria-label="Notas que citam esta"
                aria-activedescendant={
                  backlinks[activeIndex]
                    ? `backlink-${backlinks[activeIndex].id}`
                    : undefined
                }
              >
                {daily.length > 0 && (
                  <li className="backlinks__group" role="presentation">
                    Notas diárias
                  </li>
                )}
                {daily.map((backlink, index) => renderItem(backlink, index))}
                {others.length > 0 && (
                  <li className="backlinks__group" role="presentation">
                    Outras notas
                  </li>
                )}
                {others.map((backlink, index) =>
                  renderItem(backlink, daily.length + index),
                )}
              </ul>
              <div className="backlinks__foot">
                <span>
                  <kbd>↑</kbd> <kbd>↓</kbd> escolhe
                </span>
                <span>
                  <kbd>Enter</kbd> abre
                </span>
                <span>
                  <kbd>{formatNavigationShortcut(backShortcut)}</kbd> volta para
                  cá
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
