import { PlusIcon } from "@excalidraw/excalidraw/components/icons";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";

import { chevronDownIcon, templateIcon } from "./icons";
import { notesApi } from "./notesApi";

import "./NewNoteButton.scss";

import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { NoteSummary } from "./notesApi";

const UNTITLED = "Sem título";

/**
 * "Nova nota" with an arrow: the button creates a blank note, as always; the
 * arrow opens a menu to start from a template instead (or to open "Modelos").
 */
export const NewNoteButton = ({
  templates,
  onCreateBlank,
  onCreateFromTemplate,
  onManageTemplates,
}: {
  /** the notes of "Modelos" */
  templates: readonly NoteSummary[];
  onCreateBlank: () => void;
  onCreateFromTemplate: (template: NoteSummary) => void;
  /** opens the "Modelos" folder */
  onManageTemplates: () => void;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const arrowRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = (refocus = false) => {
    setIsOpen(false);
    if (refocus) {
      arrowRef.current?.focus();
    }
  };

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    // the first template (or "Nota em branco" when there's none) is ready for
    // Enter, so the keyboard works right away
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
      ".notes-new-note__item",
    );
    (items?.[1] ?? items?.[0])?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [isOpen]);

  const onMenuKeyDown = (event: ReactKeyboardEvent) => {
    const items = [
      ...(menuRef.current?.querySelectorAll<HTMLButtonElement>(
        ".notes-new-note__item",
      ) ?? []),
    ];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    if (event.key === "Escape") {
      event.preventDefault();
      // the gallery's own Escape (clearing a selection) isn't this
      event.stopPropagation();
      close(true);
    } else if (event.key === "ArrowDown") {
      focusAt(index + 1);
    } else if (event.key === "ArrowUp") {
      focusAt(index - 1);
    } else if (event.key === "Home") {
      focusAt(0);
    } else if (event.key === "End") {
      focusAt(items.length - 1);
    } else if (event.key === "Tab") {
      close();
    }
  };

  const choose = (action: () => void) => {
    close();
    action();
  };

  return (
    <span
      ref={rootRef}
      className={clsx("notes-new-note", { "notes-new-note--open": isOpen })}
    >
      <button
        type="button"
        className="notes-gallery__create notes-new-note__main"
        onClick={onCreateBlank}
        title="Nova nota"
      >
        {PlusIcon}
        {/* hidden in a narrow window: the + is enough */}
        <span className="notes-new-note__text">Nova nota</span>
      </button>
      <button
        ref={arrowRef}
        type="button"
        className="notes-new-note__arrow"
        title="Nova nota a partir de um modelo"
        aria-label="Nova nota a partir de um modelo"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close() : setIsOpen(true))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !isOpen) {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        {chevronDownIcon}
      </button>
      {isOpen && (
        <div
          ref={menuRef}
          className="notes-new-note__menu"
          role="menu"
          aria-label="Nova nota"
          onKeyDown={onMenuKeyDown}
        >
          <button
            type="button"
            role="menuitem"
            className="notes-new-note__item"
            onClick={() => choose(onCreateBlank)}
          >
            <span className="notes-new-note__thumb notes-new-note__thumb--blank">
              {PlusIcon}
            </span>
            <span className="notes-new-note__name">
              Nota em branco
              <small>o mesmo que clicar em Nova nota</small>
            </span>
          </button>
          <div className="notes-new-note__label" role="presentation">
            Modelos
          </div>
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              role="menuitem"
              className="notes-new-note__item"
              onClick={() => choose(() => onCreateFromTemplate(template))}
            >
              <span className="notes-new-note__thumb">
                {template.hasThumbnail && (
                  <img
                    src={notesApi.thumbnailURL(template)}
                    alt=""
                    draggable={false}
                  />
                )}
              </span>
              <span
                className={clsx("notes-new-note__name", {
                  "notes-new-note__name--untitled": !template.title,
                })}
              >
                {template.title || UNTITLED}
              </span>
            </button>
          ))}
          {!templates.length && (
            <p className="notes-new-note__empty">
              Nenhum modelo ainda. Abra uma nota e escolha{" "}
              <b>Salvar como modelo</b> no menu dela.
            </p>
          )}
          <div className="notes-new-note__separator" role="presentation" />
          <button
            type="button"
            role="menuitem"
            className="notes-new-note__item notes-new-note__item--footer"
            onClick={() => choose(onManageTemplates)}
          >
            {templateIcon}
            Gerenciar modelos
          </button>
        </div>
      )}
    </span>
  );
};
