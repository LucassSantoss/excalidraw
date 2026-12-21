import clsx from "clsx";
import { useEffect, useLayoutEffect, useRef } from "react";

import {
  CARD_STYLE,
  MAX_INDENT,
  applyPrefix,
  getBulletShape,
  getCardRadius,
  getIndent,
  isListType,
  numberItems,
  parseMarkdown,
} from "./formattedCard";

import "./FormattedCardEditor.scss";

import type { CardBlock, CardBlockType, CardData } from "./formattedCard";

const PLACEHOLDERS: Record<CardBlockType, string> = {
  p: "Escreva aqui, ou comece com # * 1. []",
  h1: "Título",
  h2: "Subtítulo",
  ul: "Item",
  ol: "Item",
  todo: "Tarefa",
  code: "Código",
};

/**
 * Edits the blocks of a formatted text card, one editable line (block) per
 * paragraph, title or item. A prefix typed at the start of a plain line (or
 * of a list item, to switch kinds of list) turns it into what it asks for: "# " a title, "* " or "- " a list, "1. " a
 * numbered list, "[] " a checklist item (its box is clicked to check it),
 * "```" code. Tab makes an item of a list a sub-item of the one above it,
 * Shift+Tab takes it a level back out (its own sub-items go with it).
 */
const createBlocksEditor = (body: HTMLElement, blocks: CardBlock[]) => {
  const isList = (block: HTMLElement) =>
    isListType(block.dataset.type as CardBlockType);
  const indentOf = (block: HTMLElement) =>
    getIndent({
      type: block.dataset.type as CardBlockType,
      indent: Number(block.dataset.indent ?? 0),
    });
  const getText = (block: HTMLElement) =>
    block.dataset.type === "code"
      ? block.innerText.replace(/\n$/, "")
      : (block.textContent ?? "").replace(/\u00a0/g, " ");

  const placeCaret = (block: HTMLElement, atStart = false) => {
    block.focus();
    const range = document.createRange();
    range.selectNodeContents(block);
    range.collapse(atStart);
    // after the box of a checklist item (an empty one also holds a line
    // break, see `refresh`: the caret goes before it)
    if (
      (atStart || !getText(block).length) &&
      block.firstChild?.nodeType === 1 &&
      block.firstChild.nodeName !== "BR"
    ) {
      range.setStartAfter(block.firstChild);
      range.collapse(true);
    }
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };

  const caretOffset = (block: HTMLElement) => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.isCollapsed) {
      return -1;
    }
    const range = selection.getRangeAt(0).cloneRange();
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.endContainer, range.endOffset);
    return before.toString().length;
  };

  const allBlocks = () =>
    Array.from(body.querySelectorAll<HTMLElement>(".fcard-editor__block"));

  /** numbers the numbered items, and shapes the bullets of each level */
  const renumber = () => {
    const blocks = allBlocks();
    const numbers = numberItems(
      blocks.map((b) => ({
        type: b.dataset.type as CardBlockType,
        indent: indentOf(b),
      })),
    );
    blocks.forEach((b, index) => {
      if (numbers[index]) {
        b.dataset.number = `${numbers[index]}.`;
      } else {
        delete b.dataset.number;
      }
      if (b.dataset.type === "ul") {
        b.dataset.bullet = getBulletShape(indentOf(b));
      } else {
        delete b.dataset.bullet;
      }
    });
  };

  const setIndent = (block: HTMLElement, indent: number) => {
    const level = isList(block) ? Math.max(0, Math.min(MAX_INDENT, indent)) : 0;
    if (level) {
      block.dataset.indent = String(level);
      block.style.setProperty("--fcard-nest", `${level * CARD_STYLE.nest}px`);
    } else {
      delete block.dataset.indent;
      block.style.removeProperty("--fcard-nest");
    }
  };

  /**
   * takes an item of a list a level further in (as a sub-item of the item
   * above it, so never more than one level deeper than that one) or back out,
   * with its own sub-items; false when it can't go there
   */
  const changeIndent = (block: HTMLElement, delta: 1 | -1) => {
    if (!isList(block)) {
      return false;
    }
    const level = indentOf(block);
    const previous = block.previousElementSibling as HTMLElement | null;
    const target =
      delta > 0
        ? Math.min(
            level + 1,
            MAX_INDENT,
            previous && isList(previous) ? indentOf(previous) + 1 : 0,
          )
        : level - 1;
    if (target < 0 || target === level || (delta > 0 && target < level)) {
      return false;
    }
    const moving = [block];
    for (
      let next = block.nextElementSibling as HTMLElement | null;
      next && isList(next) && indentOf(next) > level;
      next = next.nextElementSibling as HTMLElement | null
    ) {
      moving.push(next);
    }
    moving.forEach((b) => setIndent(b, indentOf(b) + target - level));
    refresh(block);
    return true;
  };

  const refresh = (block: HTMLElement) => {
    block.dataset.placeholder =
      PLACEHOLDERS[block.dataset.type as CardBlockType];
    const empty = !getText(block).length;
    block.classList.toggle("is-empty", empty);
    // an empty checklist item holds only its box, which is out of the flow
    // of the line: with no line to put it on, the browser draws the caret
    // over the box. A line break gives it the line, after the box.
    if (block.querySelector(":scope > .fcard-editor__box")) {
      const lineBreak = block.querySelector(":scope > br");
      if (empty && !lineBreak) {
        block.append(document.createElement("br"));
      } else if (!empty && lineBreak) {
        lineBreak.remove();
      }
    }
    renumber();
  };

  const setContent = (
    block: HTMLElement,
    type: CardBlockType,
    text: string,
    done = false,
  ) => {
    block.dataset.type = type;
    if (!isListType(type)) {
      setIndent(block, 0);
    }
    block.classList.toggle("is-done", type === "todo" && done);
    block.textContent = text;
    if (type === "todo") {
      const box = document.createElement("span");
      box.className = "fcard-editor__box";
      box.contentEditable = "false";
      box.setAttribute("role", "checkbox");
      box.setAttribute("aria-checked", String(done));
      block.prepend(box);
    }
    refresh(block);
  };

  const createBlock = (block: CardBlock, after?: Element | null) => {
    const element = document.createElement("div");
    element.className = "fcard-editor__block";
    element.contentEditable = "true";
    element.spellcheck = true;
    if (after) {
      after.after(element);
    } else {
      body.append(element);
    }
    element.dataset.type = block.type;
    setIndent(element, getIndent(block));
    setContent(element, block.type, block.text, block.done);
    return element;
  };

  const blockOf = (node: EventTarget | null) =>
    (node as HTMLElement | null)?.closest?.<HTMLElement>(
      ".fcard-editor__block",
    ) ?? null;

  const onInput = (event: Event) => {
    const block = blockOf(event.target);
    if (!block) {
      return;
    }
    if (block.dataset.type === "p" || isList(block)) {
      const prefixed = applyPrefix(getText(block));
      // in a list, a prefix of another kind switches the item ("[] " in a
      // bulleted list makes a checklist item); its own kind stays text
      if (prefixed && prefixed.type !== block.dataset.type) {
        setContent(block, prefixed.type, prefixed.text, prefixed.done);
        placeCaret(block);
        return;
      }
    }
    refresh(block);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const block = blockOf(event.target);
    if (!block || event.isComposing) {
      return;
    }
    const text = getText(block);
    const type = block.dataset.type as CardBlockType;
    const offset = caretOffset(block);

    // Tab never leaves the card: in a list it nests the item (Shift+Tab
    // takes it back out)
    if (
      event.key === "Tab" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      changeIndent(block, event.shiftKey ? -1 : 1);
      return;
    }

    if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
      event.preventDefault();
      if (type === "code" && !event.shiftKey) {
        // a new line in the code, or out of it on an empty last line
        if (text.endsWith("\n") || (text === "" && offset === 0)) {
          setContent(block, "code", text.replace(/\n$/, ""));
          placeCaret(createBlock({ type: "p", text: "" }, block));
        } else {
          document.execCommand("insertText", false, "\n");
        }
        return;
      }
      if (isList(block) && !text.length) {
        // an empty sub-item goes a level out, an empty item leaves the list
        if (changeIndent(block, -1)) {
          return;
        }
        setContent(block, "p", "");
        placeCaret(block);
        return;
      }
      // splits the line at the caret
      const at = offset < 0 ? text.length : offset;
      const rest = text.slice(at);
      if (at < text.length) {
        setContent(
          block,
          type,
          text.slice(0, at),
          block.classList.contains("is-done"),
        );
      }
      const next = createBlock(
        isList(block)
          ? { type, text: rest, indent: indentOf(block) }
          : { type: "p", text: rest },
        block,
      );
      placeCaret(next, true);
      return;
    }

    if (event.key === "Backspace" && offset === 0) {
      if (isList(block) && indentOf(block) > 0) {
        // a sub-item a level out first
        event.preventDefault();
        changeIndent(block, -1);
        return;
      }
      if (type !== "p") {
        // a formatted line back to plain text
        event.preventDefault();
        setContent(block, "p", text);
        placeCaret(block, true);
        return;
      }
      const previous = block.previousElementSibling as HTMLElement | null;
      if (previous) {
        event.preventDefault();
        const previousText = getText(previous);
        setContent(
          previous,
          previous.dataset.type as CardBlockType,
          previousText + text,
          previous.classList.contains("is-done"),
        );
        block.remove();
        renumber();
        placeCaret(previous);
        // the caret where the two lines met
        const range = document.createRange();
        const node = previous.lastChild;
        if (node?.nodeType === 3) {
          range.setStart(node, previousText.length);
          range.collapse(true);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
        }
      }
      return;
    }

    if (event.key === "ArrowUp" && offset === 0) {
      const previous = block.previousElementSibling as HTMLElement | null;
      if (previous) {
        event.preventDefault();
        placeCaret(previous);
      }
    } else if (event.key === "ArrowDown" && offset === text.length) {
      const next = block.nextElementSibling as HTMLElement | null;
      if (next) {
        event.preventDefault();
        placeCaret(next, true);
      }
    }
  };

  // pasted text is plain text; several lines are read as Markdown
  const onPaste = (event: ClipboardEvent) => {
    const block = blockOf(event.target);
    const text = event.clipboardData?.getData("text/plain");
    if (!block || text === undefined) {
      return;
    }
    event.preventDefault();
    if (!text.includes("\n") || block.dataset.type === "code") {
      document.execCommand("insertText", false, text);
      return;
    }
    let last: HTMLElement = block;
    const pasted = parseMarkdown(text);
    if (!getText(block).length && pasted.length) {
      const [first, ...rest] = pasted;
      setContent(block, first.type, first.text, first.done);
      setIndent(block, getIndent(first));
      refresh(block);
      rest.forEach((b) => (last = createBlock(b, last)));
    } else {
      pasted.forEach((b) => (last = createBlock(b, last)));
    }
    placeCaret(last);
  };

  const onClick = (event: MouseEvent) => {
    const box = (event.target as HTMLElement).closest?.(".fcard-editor__box");
    const block = blockOf(box);
    if (box && block) {
      event.preventDefault();
      const done = !block.classList.contains("is-done");
      block.classList.toggle("is-done", done);
      box.setAttribute("aria-checked", String(done));
    }
  };

  body.addEventListener("input", onInput);
  body.addEventListener("keydown", onKeyDown);
  body.addEventListener("paste", onPaste);
  body.addEventListener("click", onClick);

  (blocks.length ? blocks : [{ type: "p" as const, text: "" }]).forEach((b) =>
    createBlock(b),
  );

  return {
    focusEnd: () => {
      const last = body.lastElementChild as HTMLElement | null;
      if (last) {
        placeCaret(last);
      }
    },
    getBlocks: (): CardBlock[] => {
      const result = allBlocks().map((block): CardBlock => {
        const type = block.dataset.type as CardBlockType;
        const indent = indentOf(block);
        return {
          type,
          text: getText(block),
          ...(type === "todo" && { done: block.classList.contains("is-done") }),
          ...(indent > 0 && { indent }),
        };
      });
      // empty lines and items at the end aren't kept (leaving a list with
      // Esc leaves its new, empty item behind)
      while (
        result.length &&
        result[result.length - 1].type !== "code" &&
        !result[result.length - 1].text.trim()
      ) {
        result.pop();
      }
      return result;
    },
    destroy: () => {
      body.removeEventListener("input", onInput);
      body.removeEventListener("keydown", onKeyDown);
      body.removeEventListener("paste", onPaste);
      body.removeEventListener("click", onClick);
    },
  };
};

export type CardEditorPosition = {
  /** the card's top left corner on the screen */
  left: number;
  top: number;
  /** canvas zoom × the card's own scale */
  scale: number;
  /** the card's height on the canvas, in its own units */
  minHeight: number;
};

/**
 * The editor of a formatted text card, laid over the card on the canvas.
 * Clicking outside it or Escape closes it (`onDone` with the edited card).
 */
export const FormattedCardEditor = ({
  data,
  theme,
  position,
  onDone,
}: {
  data: CardData;
  theme: "light" | "dark";
  position: CardEditorPosition;
  onDone: (data: CardData) => void;
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReturnType<typeof createBlocksEditor> | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const dataRef = useRef(data);

  useLayoutEffect(() => {
    const editor = createBlocksEditor(bodyRef.current!, dataRef.current.blocks);
    editorRef.current = editor;
    editor.focusEnd();
    return () => editor.destroy();
  }, []);

  useEffect(() => {
    let done = false;
    const finish = () => {
      if (done || !editorRef.current) {
        return;
      }
      done = true;
      onDoneRef.current({
        ...dataRef.current,
        blocks: editorRef.current.getBlocks(),
      });
    };
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        finish();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" ||
        (event.key === "Enter" && (event.metaKey || event.ctrlKey))
      ) {
        event.preventDefault();
        event.stopPropagation();
        finish();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    rootRef.current?.addEventListener("keydown", onKeyDown);
    const root = rootRef.current;
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      root?.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className={clsx("fcard-editor", `fcard-editor--${theme}`, {
        "fcard-editor--titled": !!data.title,
      })}
      style={{
        left: position.left,
        top: position.top,
        width: data.width,
        minHeight: position.minHeight,
        transform: `scale(${position.scale})`,
        // its corners as round as its card's
        ["--fcard-radius" as string]: `${getCardRadius(data)}px`,
      }}
      // keeps the editor's own keys (letters, Delete...) from the canvas
      onKeyDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {data.title && (
        <div className="fcard-editor__header">
          <span className="fcard-editor__title">{data.title}</span>
          <span className="fcard-editor__badge">Markdown</span>
        </div>
      )}
      <div
        ref={bodyRef}
        className="fcard-editor__body"
        aria-label="Texto formatado"
      />
      <div className="fcard-editor__hints" aria-hidden="true">
        <span>
          <kbd>#</kbd> título
        </span>
        <span>
          <kbd>*</kbd> lista
        </span>
        <span>
          <kbd>1.</kbd> numerada
        </span>
        <span>
          <kbd>[]</kbd> tarefa
        </span>
        <span className="fcard-editor__close">
          <kbd>Esc</kbd> fechar
        </span>
      </div>
    </div>
  );
};
