import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { isDarwin } from "@excalidraw/common";
import {
  getTextLinkAtPoint,
  isTextElement,
  newElementWith,
} from "@excalidraw/element";
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState } from "react";

import type { ExcalidrawTextElement } from "@excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";

import { plusIcon } from "./icons";
import { foldersApi, getFolderPaths, notesApi } from "./notesApi";
import {
  getElementTextLinks,
  getNoteLinkRefs,
  NOTE_LINKS_CUSTOM_DATA_KEY,
  noteLinkStore,
  pruneNoteLinkRefs,
  slugifyNoteTitle,
  suggestNotes,
} from "./noteLinks";

import "./NoteLinkComponents.scss";

import { openInBrowser } from "./textUrls";

import type {
  NoteLinkRef,
  NoteLinkTarget,
  NoteMention,
  TextLink,
} from "./noteLinks";

export const NOTE_LINK_MODIFIER_LABEL = isDarwin ? "⌘" : "Ctrl";

/** the key held to open a link: Cmd on macOS, Ctrl elsewhere (both work) */
const isLinkModifierPressed = (event: { metaKey: boolean; ctrlKey: boolean }) =>
  event.metaKey || event.ctrlKey;

/** the editor's canvas that gets the pointer events */
const isEditorCanvas = (
  target: EventTarget | null,
  container: HTMLElement | null,
) =>
  target instanceof HTMLCanvasElement &&
  target.classList.contains("interactive") &&
  !!container?.contains(target);

/** the link (to a note, or a web address) drawn at the given point of the
 * window, if any */
const getTextLinkAtWindowPoint = (
  api: ExcalidrawImperativeAPI,
  clientX: number,
  clientY: number,
): { link: TextLink; element: ExcalidrawTextElement } | null => {
  const appState = api.getAppState();
  const zoom = appState.zoom.value;
  const point = {
    x: (clientX - appState.offsetLeft) / zoom - appState.scrollX,
    y: (clientY - appState.offsetTop) / zoom - appState.scrollY,
  };
  const elements = api.getSceneElements();
  for (let index = elements.length - 1; index >= 0; index--) {
    const element = elements[index];
    if (
      !isTextElement(element) ||
      element.id === appState.editingTextElement?.id ||
      !getElementTextLinks(element).length
    ) {
      continue;
    }
    const hit = getTextLinkAtPoint(element, point, 2 / zoom);
    if (hit) {
      const link = getElementTextLinks(element).find(
        (candidate) => candidate.start === hit.range.start,
      );
      if (link) {
        return { link, element };
      }
    }
  }
  return null;
};

/** `github.com/excalidraw/excalidraw`: the address, shorter */
const shortenUrl = (url: string) => {
  const shown = url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return shown.length > 40 ? `${shown.slice(0, 39)}…` : shown;
};

const describeMention = (mention: NoteMention) =>
  mention.notes.length > 1
    ? `${mention.notes.length} notas se chamam “${mention.notes[0].title}”: ${NOTE_LINK_MODIFIER_LABEL}+clique para escolher`
    : `${NOTE_LINK_MODIFIER_LABEL}+clique para abrir “${mention.notes[0].title}”`;

const describeTextLink = (link: TextLink) =>
  link.kind === "url"
    ? `${NOTE_LINK_MODIFIER_LABEL}+clique para abrir no navegador: ${shortenUrl(
        link.url,
      )}`
    : describeMention(link.mention);

/**
 * Cmd+click (macOS) or Ctrl+click on a link to a note opens it (or, when
 * several notes have that title, the search for it); on a web address, opens
 * it in the browser. Hovering a link tells so; holding the key makes the
 * pointer a hand.
 */
export const useNoteLinkClicks = ({
  api,
  containerRef,
  onOpenNote,
  onOpenSearch,
}: {
  api: ExcalidrawImperativeAPI | null;
  containerRef: React.RefObject<HTMLElement | null>;
  onOpenNote: (note: NoteLinkTarget) => void;
  /** several notes have the title: let the user pick one */
  onOpenSearch: (query: string) => void;
}) => {
  const [hover, setHover] = useState<{
    link: TextLink;
    x: number;
    y: number;
    isModifierPressed: boolean;
  } | null>(null);

  const callbacksRef = useRef({ onOpenNote, onOpenSearch });
  callbacksRef.current = { onOpenNote, onOpenSearch };

  useEffect(() => {
    if (!api) {
      return;
    }
    const container = containerRef.current;
    let lastPointer: { x: number; y: number } | null = null;
    let frame = 0;

    const updateHover = (isModifierPressed: boolean) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const found =
          lastPointer &&
          // what's under the pointer now: not, e.g., the search opened over
          // the canvas since it last moved
          isEditorCanvas(
            document.elementFromPoint(lastPointer.x, lastPointer.y),
            container,
          )
            ? getTextLinkAtWindowPoint(api, lastPointer.x, lastPointer.y)
            : null;
        setHover((current) =>
          found
            ? {
                link: found.link,
                x: lastPointer!.x,
                y: lastPointer!.y,
                isModifierPressed,
              }
            : current && null,
        );
      });
    };

    const onPointerMove = (event: PointerEvent) => {
      // not while drawing or dragging something
      lastPointer = event.buttons
        ? null
        : { x: event.clientX, y: event.clientY };
      updateHover(isLinkModifierPressed(event));
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Meta" || event.key === "Control") {
        updateHover(isLinkModifierPressed(event));
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (
        event.button !== 0 ||
        !isLinkModifierPressed(event) ||
        !isEditorCanvas(event.target, container)
      ) {
        return;
      }
      const found = getTextLinkAtWindowPoint(api, event.clientX, event.clientY);
      if (!found) {
        return;
      }
      // not a click for the editor (selecting, Cmd+drag…)
      event.preventDefault();
      event.stopImmediatePropagation();
      setHover(null);
      if (found.link.kind === "url") {
        openInBrowser(found.link.url);
        return;
      }
      const { mention } = found.link;
      const notes = mention.notes
        .map((note) => noteLinkStore.getIndex().notes.get(note.id))
        .filter((note): note is NoteLinkTarget => !!note);
      if (notes.length === 1) {
        callbacksRef.current.onOpenNote(notes[0]);
      } else if (notes.length > 1) {
        callbacksRef.current.onOpenSearch(notes[0].title);
      } else {
        api.setToast({
          message: `A nota “${mention.label}” não existe mais.`,
          closable: true,
          duration: 4000,
        });
      }
    };

    // Ctrl+click on macOS: the context menu would open over the note
    const onContextMenu = (event: MouseEvent) => {
      if (
        event.ctrlKey &&
        isEditorCanvas(event.target, container) &&
        getTextLinkAtWindowPoint(api, event.clientX, event.clientY)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };

    const onLeave = () => {
      lastPointer = null;
      setHover(null);
    };

    window.addEventListener("pointermove", onPointerMove, { capture: true });
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("keyup", onKey, { capture: true });
    window.addEventListener("blur", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointerMove, {
        capture: true,
      });
      window.removeEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
      window.removeEventListener("contextmenu", onContextMenu, {
        capture: true,
      });
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("keyup", onKey, { capture: true });
      window.removeEventListener("blur", onLeave);
    };
  }, [api, containerRef]);

  return hover;
};

export const NoteLinkHoverTooltip = ({
  hover,
  theme,
}: {
  hover: ReturnType<typeof useNoteLinkClicks>;
  theme: "light" | "dark";
}) =>
  hover ? (
    <div
      className={clsx("note-link-tooltip", {
        "note-link-tooltip--dark": theme === "dark",
      })}
      role="tooltip"
      style={{ left: hover.x + 12, top: hover.y + 18 }}
    >
      {describeTextLink(hover.link)}
    </div>
  ) : null;

// ---------------------------------------------------------------------------
// suggestions while typing `@` in a text

const WYSIWYG_SELECTOR = "textarea.excalidraw-wysiwyg";
/** `@` and what follows, up to the caret (no line break, at most 60 chars) */
const MENTION_QUERY = /(?:^|[^\p{L}\p{N}_@])@([^@\n]{0,60})$/u;

/** where the caret of a textarea is in the window (copies its text into a
 * hidden element laid out the same way, then measures it) */
const getCaretPosition = (textarea: HTMLTextAreaElement, index: number) => {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  for (const property of [
    "boxSizing",
    "width",
    "paddingTop",
    "paddingRight",
    "paddingBottom",
    "paddingLeft",
    "borderTopWidth",
    "borderRightWidth",
    "borderBottomWidth",
    "borderLeftWidth",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "fontStyle",
    "letterSpacing",
    "lineHeight",
    "textAlign",
    "textTransform",
    "wordSpacing",
    "tabSize",
    "whiteSpace",
    "wordBreak",
    "overflowWrap",
  ] as const) {
    mirror.style[property] = style[property];
  }
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    top: "0",
    left: "-9999px",
    whiteSpace: style.whiteSpace || "pre-wrap",
  });
  mirror.textContent = textarea.value.slice(0, index);
  const marker = document.createElement("span");
  marker.textContent = textarea.value.slice(index, index + 1) || "​";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const rect = textarea.getBoundingClientRect();
  // the textarea is scaled with the canvas zoom
  const scale = textarea.offsetWidth ? rect.width / textarea.offsetWidth : 1;
  const lineHeight = marker.offsetHeight;
  const position = {
    x: rect.left + (marker.offsetLeft - textarea.scrollLeft) * scale,
    y:
      rect.top +
      (marker.offsetTop - textarea.scrollTop) * scale +
      lineHeight * scale,
  };
  mirror.remove();
  return position;
};

type Suggestions = {
  textarea: HTMLTextAreaElement;
  /** where the `@` is in the textarea's value */
  atIndex: number;
  query: string;
  notes: NoteLinkTarget[];
  /** the title of the note "Criar nota" makes (`null`: not offered) */
  createTitle: string | null;
  /** the note picked (`notes.length`: "Criar nota"; -1: nothing, so Enter
   * stays a new line) */
  activeIndex: number;
  x: number;
  y: number;
};

/**
 * The title of the note to offer creating for what's typed after `@`, or
 * `null`: nothing typed yet, a space at the end (the sentence goes on), a
 * note already has that title, or it starts with a whole title and goes on
 * (`@RSA na prática e mais…`: a link already written, then more text)
 */
const getCreateTitle = (query: string, notes: readonly NoteLinkTarget[]) => {
  const title = query.trim();
  if (title.length < 2 || /\s$/.test(query)) {
    return null;
  }
  const slug = slugifyNoteTitle(title);
  if (!slug) {
    return null;
  }
  const isTaken = notes.some((note) => {
    const titleSlug = slugifyNoteTitle(note.title);
    return (
      !!titleSlug && (titleSlug === slug || slug.startsWith(`${titleSlug}-`))
    );
  });
  return isTaken ? null : title;
};

/**
 * Typing `@` in a text of the drawing suggests notes to link to: arrows to
 * pick one, Enter (or Tab, or a click) to write its title, Esc to keep
 * typing. A picked note is remembered in the text element (see
 * `customData.noteLinks`) once editing it ends.
 */
export const NoteLinkSuggestions = ({
  api,
  containerRef,
  currentNoteId,
  theme,
}: {
  api: ExcalidrawImperativeAPI | null;
  containerRef: React.RefObject<HTMLElement | null>;
  currentNoteId: string;
  theme: "light" | "dark";
}) => {
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const suggestionsRef = useRef(suggestions);
  suggestionsRef.current = suggestions;
  const [folderNames, setFolderNames] = useState<Map<string, string>>(
    () => new Map(),
  );
  const listRef = useRef<HTMLUListElement>(null);

  // links picked in the text being edited, stored once editing ends
  const pendingRefsRef = useRef(new Map<string, NoteLinkRef[]>());

  useEffect(() => {
    foldersApi
      .list()
      .then((folders) => setFolderNames(getFolderPaths(folders)))
      .catch(() => {});
  }, []);

  const update = useCallback(
    (textarea: HTMLTextAreaElement) => {
      const caret = textarea.selectionStart;
      const match =
        caret === textarea.selectionEnd
          ? textarea.value.slice(0, caret).match(MENTION_QUERY)
          : null;
      if (!match) {
        setSuggestions(null);
        return;
      }
      const query = match[1];
      const allNotes = noteLinkStore.getNotes();
      const notes = suggestNotes(query, allNotes, {
        excludeId: currentNoteId,
      });
      const createTitle = getCreateTitle(query, allNotes);
      if (!notes.length && !createTitle) {
        setSuggestions(null);
        return;
      }
      const atIndex = caret - query.length - 1;
      const position = getCaretPosition(textarea, atIndex);
      const count = notes.length + (createTitle ? 1 : 0);
      setSuggestions((current) => ({
        textarea,
        atIndex,
        query,
        notes,
        createTitle,
        // only "Criar nota": nothing picked until ↓, so Enter is a new line
        activeIndex:
          current && current.atIndex === atIndex && current.query === query
            ? Math.min(current.activeIndex, count - 1)
            : notes.length
            ? 0
            : -1,
        x: position.x,
        y: position.y,
      }));
    },
    [currentNoteId],
  );

  /** writes `@title` in place of what was typed after the `@` */
  const insertMention = useCallback((title: string) => {
    const current = suggestionsRef.current;
    if (!current) {
      return;
    }
    const { textarea, atIndex } = current;
    const caret = textarea.selectionStart;
    const after = textarea.value.slice(caret);
    const inserted = `@${title}${/^\s/.test(after) ? "" : " "}`;
    textarea.value = textarea.value.slice(0, atIndex) + inserted + after;
    const newCaret = atIndex + inserted.length;
    textarea.setSelectionRange(newCaret, newCaret);
    setSuggestions(null);
    // the editor updates the text element on `input`
    textarea.dispatchEvent(new Event("input"));
  }, []);

  /** remembers the note picked, for the text being edited */
  const rememberLink = useCallback(
    (elementId: string | undefined, note: NoteLinkTarget) => {
      if (elementId) {
        const refs = pendingRefsRef.current.get(elementId) ?? [];
        pendingRefsRef.current.set(elementId, [
          ...refs,
          { label: note.title, noteId: note.id },
        ]);
      }
    },
    [],
  );

  const pick = useCallback(
    (note: NoteLinkTarget) => {
      insertMention(note.title);
      rememberLink(api?.getAppState().editingTextElement?.id, note);
    },
    [api, insertMention, rememberLink],
  );

  /**
   * "Criar nota": writes the link right away (the text keeps the focus),
   * creates the note next to this one (in "Minhas notas" if this folder only
   * holds daily notes) and links it once it exists
   */
  const create = useCallback(
    (title: string) => {
      const elementId = api?.getAppState().editingTextElement?.id;
      insertMention(title);
      const folderId =
        noteLinkStore.getNotes().find((note) => note.id === currentNoteId)
          ?.folderId ?? null;
      notesApi
        .create(title, folderId)
        .catch(() => notesApi.create(title, null))
        .then((note) => {
          // the link is drawn as soon as the note is known (by its title);
          // the note itself is remembered in the text once editing ends
          noteLinkStore.setNotes([...noteLinkStore.getNotes(), note]);
          rememberLink(elementId, note);
        })
        .catch((error) => console.error("Failed to create the note", error));
    },
    [api, currentNoteId, insertMention, rememberLink],
  );

  useEffect(() => {
    const container = containerRef.current;
    const getTextarea = (target: EventTarget | null) =>
      target instanceof HTMLTextAreaElement &&
      target.matches(WYSIWYG_SELECTOR) &&
      container?.contains(target)
        ? target
        : null;

    const onInput = (event: Event) => {
      const textarea = getTextarea(event.target);
      if (textarea) {
        update(textarea);
      }
    };

    const onCaretMove = (event: Event) => {
      const textarea = getTextarea(event.target);
      if (textarea && suggestionsRef.current) {
        // after the caret moved
        requestAnimationFrame(() => update(textarea));
      }
    };

    // before the text editor's own keys (Enter: new line, Esc: done)
    const onKeyDown = (event: KeyboardEvent) => {
      const current = suggestionsRef.current;
      if (!current || !getTextarea(event.target) || event.isComposing) {
        return;
      }
      const count = current.notes.length + (current.createTitle ? 1 : 0);
      if (event.key === "ArrowDown") {
        setSuggestions({
          ...current,
          activeIndex: (current.activeIndex + 1) % count,
        });
      } else if (event.key === "ArrowUp") {
        setSuggestions({
          ...current,
          activeIndex:
            current.activeIndex < 0
              ? count - 1
              : (current.activeIndex - 1 + count) % count,
        });
      } else if (
        (event.key === "Enter" || event.key === "Tab") &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        current.activeIndex >= 0
      ) {
        if (current.activeIndex < current.notes.length) {
          pick(current.notes[current.activeIndex]);
        } else if (current.createTitle) {
          create(current.createTitle);
        }
      } else if (event.key === "Escape") {
        setSuggestions(null);
      } else {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          onCaretMove(event);
        }
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const onFocusOut = (event: FocusEvent) => {
      if (getTextarea(event.target)) {
        setSuggestions(null);
      }
    };

    window.addEventListener("input", onInput, { capture: true });
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("click", onCaretMove, { capture: true });
    window.addEventListener("focusout", onFocusOut, { capture: true });
    return () => {
      window.removeEventListener("input", onInput, { capture: true });
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("click", onCaretMove, { capture: true });
      window.removeEventListener("focusout", onFocusOut, { capture: true });
    };
  }, [containerRef, update, pick, create]);

  // stores the picked links in their text elements once editing ends
  useEffect(() => {
    if (!api) {
      return;
    }
    return api.onChange((elements, appState) => {
      const pending = pendingRefsRef.current;
      if (!pending.size || appState.editingTextElement) {
        return;
      }
      let changed = false;
      const nextElements = elements.map((element) => {
        const picked = pending.get(element.id);
        if (!picked || !isTextElement(element)) {
          return element;
        }
        const refs = pruneNoteLinkRefs(element.originalText, [
          ...picked,
          ...getNoteLinkRefs(element),
        ]);
        changed = true;
        return newElementWith(element, {
          customData: {
            ...element.customData,
            [NOTE_LINKS_CUSTOM_DATA_KEY]: refs,
          },
        });
      });
      pending.clear();
      if (changed) {
        api.updateScene({
          elements: nextElements,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }
    });
  }, [api]);

  // keeps the note picked with the keyboard in view
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(
        `[data-index="${suggestions?.activeIndex ?? 0}"]`,
      )
      ?.scrollIntoView({ block: "nearest" });
  }, [suggestions?.activeIndex]);

  if (!suggestions) {
    return null;
  }

  return (
    <div
      className={clsx("note-link-suggestions", {
        "note-link-suggestions--dark": theme === "dark",
      })}
      style={{
        left: Math.min(suggestions.x, window.innerWidth - 300),
        top: Math.min(suggestions.y + 4, window.innerHeight - 260),
      }}
      // keeps the focus in the text being edited (blurring it ends editing)
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      {!!suggestions.notes.length && (
        <div className="note-link-suggestions__header">Link para a nota</div>
      )}
      <ul ref={listRef} role="listbox" aria-label="Notas para linkar">
        {suggestions.notes.map((note, index) => (
          <li
            key={note.id}
            data-index={index}
            role="option"
            aria-selected={index === suggestions.activeIndex}
            className={clsx("note-link-suggestions__item", {
              "note-link-suggestions__item--active":
                index === suggestions.activeIndex,
            })}
            onPointerMove={() =>
              index !== suggestions.activeIndex &&
              setSuggestions({ ...suggestions, activeIndex: index })
            }
            onClick={() => pick(note)}
          >
            <span className="note-link-suggestions__title">{note.title}</span>
            <span className="note-link-suggestions__folder">
              {note.folderId
                ? folderNames.get(note.folderId) ?? ""
                : "Minhas notas"}
            </span>
          </li>
        ))}
        {suggestions.createTitle && (
          <li
            data-index={suggestions.notes.length}
            role="option"
            aria-selected={suggestions.activeIndex === suggestions.notes.length}
            className={clsx(
              "note-link-suggestions__item note-link-suggestions__create",
              {
                "note-link-suggestions__item--active":
                  suggestions.activeIndex === suggestions.notes.length,
              },
            )}
            onPointerMove={() =>
              suggestions.activeIndex !== suggestions.notes.length &&
              setSuggestions({
                ...suggestions,
                activeIndex: suggestions.notes.length,
              })
            }
            onClick={() => create(suggestions.createTitle!)}
          >
            <span className="note-link-suggestions__title">
              {plusIcon}
              Criar nota "{suggestions.createTitle}"
            </span>
          </li>
        )}
      </ul>
      <div className="note-link-suggestions__footer">
        {suggestions.activeIndex < 0 ? (
          <>
            <kbd>↓</kbd> escolher · <kbd>Enter</kbd> nova linha
          </>
        ) : (
          <>
            <kbd>↑</kbd>
            <kbd>↓</kbd> escolher · <kbd>Enter</kbd>{" "}
            {suggestions.activeIndex < suggestions.notes.length
              ? "linkar"
              : "criar"}{" "}
            · <kbd>esc</kbd> fechar
          </>
        )}
      </div>
    </div>
  );
};
