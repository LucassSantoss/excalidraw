/**
 * Formatted text cards: a card in a note with titles, lists, numbered lists,
 * clickable checklists, quotes, tables, images and code, written with
 * Markdown-like prefixes ("# ", "* ", "1. ", "[] ", "> ") or made from a
 * dropped .md file. The text of each block is kept as Markdown (bold,
 * italics, links... the editor shows their marks) and drawn formatted.
 *
 * On the canvas a card is an ordinary image element (no new element type in
 * the editor): its picture is an SVG drawn here from the card's blocks, kept
 * in the element's `customData`. Being a picture on the canvas, anything
 * drawn over it stays on top of it, and it exports like any image. It's
 * edited in an editor laid over it (`FormattedCardEditor`).
 */
import { getCornerRadius } from "@excalidraw/element";

import type {
  ExcalidrawElement,
  ExcalidrawImageElement,
} from "@excalidraw/element/types";

import {
  highlightCode,
  isTableSeparator,
  parseInline,
  parseTable,
} from "./markdownInline";

import type { CodeTokenKind, InlineRun, TableAlign } from "./markdownInline";

export const CARD_KEY = "excalidrawNotesCard";

export type CardBlockType =
  | "p"
  | "h1"
  | "h2"
  /** a title of a third level or deeper ("### ") */
  | "h3"
  | "ul"
  | "ol"
  | "todo"
  | "code"
  | "quote"
  /** a horizontal rule ("---") */
  | "hr"
  /** a table, its Markdown in `text` */
  | "table"
  /** a picture, its description in `text` */
  | "image";

export type CardBlock = {
  type: CardBlockType;
  text: string;
  /** a checked item of a checklist */
  done?: boolean;
  /**
   * how deep an item of a list is nested (a sub-item is 1, its own sub-item
   * 2...); left out at the first level and on other blocks
   */
  indent?: number;
  /** the language of a block of code ("```js"), for its colors */
  lang?: string;
  /**
   * a picture: what it shows (a `data:` URL when it was found and kept with
   * the card, otherwise the address or file the Markdown named)
   */
  src?: string;
  /** a picture's own size (the card draws it no wider than itself) */
  imageWidth?: number;
  imageHeight?: number;
};

/** the blocks that hold no text to edit */
export const isAtomicBlock = (type: CardBlockType) =>
  type === "hr" || type === "image";

/** a picture of a card that was found (kept in it) */
export const hasImage = (block: CardBlock) =>
  block.type === "image" && !!block.src?.startsWith("data:image/");

export type CardData = {
  v: 1;
  /** the name of the file it was made from (shown at its top) */
  title?: string;
  blocks: CardBlock[];
  /** the width the card is laid out at (the element may be scaled) */
  width: number;
  /**
   * the height it was given by dragging its top or bottom edge, in the units
   * of `width` (none: as tall as its text). Never shorter than its text: the
   * card grows when the text needs more room.
   */
  height?: number;
  /**
   * the radius of its corners, in the units of `width`, when the element has
   * round edges (the canvas cuts the picture to the element's own round
   * corners, so the picture's follow them); otherwise `CARD_STYLE.radius`
   */
  radius?: number;
  /**
   * the file of the picture drawn from this data: undo can take an element's
   * data back without its picture, and then the picture is drawn again
   */
  fileId?: string;
  /**
   * the theme its pictures were drawn for: the dark theme turns the card's
   * picture dark with a filter, so its photos are drawn inverted for it
   */
  theme?: "light" | "dark";
};

export type CardElement = ExcalidrawImageElement & {
  customData: { [CARD_KEY]: CardData };
};

export const DEFAULT_CARD_WIDTH = 440;

export const isCardElement = (
  element: ExcalidrawElement | null | undefined,
): element is CardElement =>
  !!element &&
  element.type === "image" &&
  !!(element.customData as Record<string, unknown> | undefined)?.[CARD_KEY];

export const getCardData = (element: CardElement): CardData =>
  element.customData[CARD_KEY];

/** how deep a list can nest (Tab in the editor stops there) */
export const MAX_INDENT = 4;

const LIST_TYPES: readonly CardBlockType[] = ["ul", "ol", "todo"];

export const isListType = (type: CardBlockType) => LIST_TYPES.includes(type);

/** how deep a block is nested (only items of a list are) */
export const getIndent = (block: { type: CardBlockType; indent?: number }) =>
  isListType(block.type)
    ? Math.max(0, Math.min(MAX_INDENT, Math.floor(block.indent ?? 0)))
    : 0;

/**
 * the number of each item of a numbered list (0 for the other blocks): each
 * level counts on its own, and a list nested under an item starts again
 */
export const numberItems = (
  blocks: readonly { type: CardBlockType; indent?: number }[],
): number[] => {
  // the number of the last item at each level, 0 when it wasn't numbered
  const counters: number[] = [];
  return blocks.map((block) => {
    if (!isListType(block.type)) {
      counters.length = 0;
      return 0;
    }
    const level = getIndent(block);
    // a deeper list ends with an item above it
    counters.length = level + 1;
    counters[level] = block.type === "ol" ? (counters[level] ?? 0) + 1 : 0;
    return counters[level];
  });
};

/** the marker of a bulleted item at each level: a dot, a ring, a square */
export const getBulletShape = (indent: number) =>
  (["disc", "circle", "square"] as const)[indent % 3];

/** the card's scale on the canvas (it may have been resized) */
export const cardScale = (element: CardElement) =>
  element.width / getCardData(element).width || 1;

/**
 * the radius the card's corners are drawn with, in the units of its width:
 * with round edges the canvas cuts the picture to the element's corners, so
 * the picture's border follows them (none: the card's own corners). For a
 * size other than the element's own, `width` and `height` (on the canvas).
 */
export const cardRadius = (
  element: CardElement,
  width = element.width,
  height = element.height,
) =>
  element.roundness
    ? Math.round(
        (getCornerRadius(Math.min(width, height), element) /
          cardScale(element)) *
          10,
      ) / 10
    : undefined;

export const isCardEmpty = (data: CardData) =>
  !data.title &&
  data.blocks.every(
    (block) => !block.text.trim() && !isAtomicBlock(block.type),
  );

// ---------------------------------------------------------------------------
// prefixes typed at the start of a line

type PrefixRule = { pattern: RegExp; type: CardBlockType; done?: boolean };

const PREFIX_RULES: PrefixRule[] = [
  { pattern: /^#{3,6} /, type: "h3" },
  { pattern: /^## /, type: "h2" },
  { pattern: /^# /, type: "h1" },
  { pattern: /^[-*] ?\[ ?\] /, type: "todo" },
  { pattern: /^[-*] ?\[[xX]\] /, type: "todo", done: true },
  { pattern: /^\[ ?\] /, type: "todo" },
  { pattern: /^\[[xX]\] /, type: "todo", done: true },
  { pattern: /^[-*] /, type: "ul" },
  { pattern: /^\d+[.)] /, type: "ol" },
  { pattern: /^> /, type: "quote" },
  // "``` " or with its language, "```js " (Enter works too: see the editor)
  { pattern: /^```([\w+#.-]*) /, type: "code" },
];

/**
 * the formatting a line of plain text asks for with its prefix ("# " a
 * title, "* " or "- " a list, "1. " a numbered list, "[] " a checklist item,
 * "> " a quote, "```" code, with its language: "```js "), and its text
 * without the prefix
 */
export const applyPrefix = (
  text: string,
): {
  type: CardBlockType;
  text: string;
  done: boolean;
  lang?: string;
} | null => {
  const normalized = text.replace(/\u00a0/g, " ");
  for (const rule of PREFIX_RULES) {
    const match = normalized.match(rule.pattern);
    if (match) {
      return {
        type: rule.type,
        text: normalized.slice(match[0].length),
        done: !!rule.done,
        ...(rule.type === "code" && match[1] && { lang: match[1] }),
      };
    }
  }
  return null;
};

/** a line that is a horizontal rule ("---", "***", "___") */
export const isRuleLine = (text: string) =>
  /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(text.replace(/\u00a0/g, " "));

// ---------------------------------------------------------------------------
// Markdown files

/** the address of a picture or link written `(address "title")` */
const targetOf = (raw: string) =>
  raw
    .trim()
    .replace(/^<(.*)>$/, "$1")
    .replace(/\s+("[^"]*"|'[^']*')$/, "")
    .trim();

/** a picture alone on its line: `![what it shows](file.png)`, also linked */
const IMAGE_LINE =
  /^\s*(?:\[\s*)?!\[([^\]]*)\]\(([^)]*)\)(?:\s*\]\([^)]*\))?\s*$/;

/** a line of a list (its marker and text), or null */
const LIST_LINE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** the blocks of a Markdown document */
export const parseMarkdown = (markdown: string): CardBlock[] => {
  const blocks: CardBlock[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  // the columns where the open items of a list start, to know how deep the
  // next item is (an item further in than the one before it is its sub-item)
  const listColumns: number[] = [];
  const levelOf = (line: string) => {
    const column = (line.match(/^[ \t]*/)?.[0] ?? "").replace(
      /\t/g,
      "    ",
    ).length;
    while (
      listColumns.length &&
      listColumns[listColumns.length - 1] >= column
    ) {
      listColumns.pop();
    }
    const level = Math.min(listColumns.length, MAX_INDENT);
    listColumns.push(column);
    return level ? { indent: level } : {};
  };
  /** lines of a paragraph: a line break where one ends with two spaces */
  const joinLines = (parts: string[]) =>
    parts
      .map((part, i) =>
        i === parts.length - 1
          ? part.trim()
          : / {2,}$|\\$/.test(part)
          ? `${part.replace(/(\s+|\\)$/, "")}\n`
          : `${part.trim()} `,
      )
      .join("");
  const endParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "p", text: joinLines(paragraph) });
      paragraph = [];
    }
  };
  let i = 0;
  // front matter (`---` ... `---` at the top) is about the file, not shown
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex(
      (line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line),
    );
    if (end > 0) {
      i = end + 1;
    }
  }

  for (; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)/);
    if (fence) {
      endParagraph();
      listColumns.length = 0;
      const code: string[] = [];
      for (
        i++;
        i < lines.length && !lines[i].trim().startsWith(fence[1]);
        i++
      ) {
        code.push(lines[i]);
      }
      blocks.push({
        type: "code",
        text: code.join("\n"),
        ...(fence[2] && { lang: fence[2] }),
      });
      continue;
    }
    if (!line.trim()) {
      endParagraph();
      continue;
    }
    // comments of HTML say nothing to show
    if (/^\s*<!--.*-->\s*$/.test(line)) {
      continue;
    }
    // a line of "=" or "-" under a paragraph makes it a title
    if (paragraph.length && /^\s{0,3}(=+|-+)\s*$/.test(line)) {
      blocks.push({
        type: line.trim().startsWith("=") ? "h1" : "h2",
        text: joinLines(paragraph),
      });
      paragraph = [];
      continue;
    }
    if (isRuleLine(line)) {
      endParagraph();
      listColumns.length = 0;
      blocks.push({ type: "hr", text: "" });
      continue;
    }
    let match = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (match) {
      endParagraph();
      listColumns.length = 0;
      blocks.push({
        type:
          match[1].length === 1 ? "h1" : match[1].length === 2 ? "h2" : "h3",
        text: match[2],
      });
      continue;
    }
    if (line.includes("|") && isTableSeparator(lines[i + 1] ?? "")) {
      endParagraph();
      listColumns.length = 0;
      const rows = [line.trim(), lines[i + 1].trim()];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
        if (!lines[i].trim()) {
          break;
        }
        rows.push(lines[i].trim());
      }
      i--;
      blocks.push({ type: "table", text: rows.join("\n") });
      continue;
    }
    match = line.match(IMAGE_LINE);
    if (match) {
      endParagraph();
      listColumns.length = 0;
      blocks.push({ type: "image", text: match[1], src: targetOf(match[2]) });
      continue;
    }
    if (/^\s*>/.test(line)) {
      endParagraph();
      listColumns.length = 0;
      const quote: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) {
        quote.push(lines[i].replace(/^\s*(>\s?)+/, ""));
      }
      i--;
      // its own paragraphs (an empty "> ") on lines of their own
      const text = quote
        .join("\n")
        .split(/\n\s*\n/)
        .map((part) =>
          joinLines(
            part
              .split("\n")
              .map((l, k, all) =>
                k < all.length - 1 && LIST_LINE.test(all[k + 1]) ? `${l}  ` : l,
              ),
          ),
        )
        .join("\n");
      blocks.push({ type: "quote", text });
      continue;
    }
    match = line.match(/^\s*[-*+]\s+\[( |x|X)?\]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({
        type: "todo",
        text: match[2],
        done: /x/i.test(match[1] ?? ""),
        ...levelOf(line),
      });
      continue;
    }
    match = line.match(/^\s*[-*+]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({ type: "ul", text: match[1], ...levelOf(line) });
      continue;
    }
    match = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({ type: "ol", text: match[1], ...levelOf(line) });
      continue;
    }
    // a line further in, right after an item, goes on with the item
    const last = blocks[blocks.length - 1];
    if (
      !paragraph.length &&
      last &&
      isListType(last.type) &&
      /^\s{2,}\S/.test(line) &&
      lines[i - 1]?.trim()
    ) {
      last.text = `${last.text} ${line.trim()}`;
      continue;
    }
    listColumns.length = 0;
    paragraph.push(line);
  }
  endParagraph();
  return blocks;
};

/** the card as Markdown (what it would be as a .md file) */
export const toMarkdown = (data: CardData) => {
  const numbers = numberItems(data.blocks);
  return data.blocks
    .map((block, index) => {
      // four spaces a level: enough to nest under "- " and "1. " alike
      const nest = "    ".repeat(getIndent(block));
      switch (block.type) {
        case "h1":
          return `# ${block.text}`;
        case "h2":
          return `## ${block.text}`;
        case "h3":
          return `### ${block.text}`;
        case "ul":
          return `${nest}- ${block.text}`;
        case "ol":
          return `${nest}${numbers[index]}. ${block.text}`;
        case "todo":
          return `${nest}- [${block.done ? "x" : " "}] ${block.text}`;
        case "code":
          return `\`\`\`${block.lang ?? ""}\n${block.text}\n\`\`\``;
        case "quote":
          return block.text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n");
        case "hr":
          return "---";
        case "table":
          return block.text;
        case "image":
          return `![${block.text}](${block.src ?? ""})`;
        default:
          return block.text.replace(/\n/g, "  \n");
      }
    })
    .join("\n");
};

// ---------------------------------------------------------------------------
// drawing the card

export const CARD_FONT =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const CARD_MONO_FONT =
  'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

/** sizes shared by the picture and the editor (`FormattedCardEditor.scss`) */
export const CARD_STYLE = {
  padX: 18,
  padTop: 12,
  padBottom: 14,
  header: 36,
  radius: 14,
  indent: 26,
  /** how much further in each level of a nested list starts */
  nest: 24,
  box: 16,
  codePad: 10,
  /** a quote's text, after its bar */
  quoteIndent: 16,
  /** the space around a table's text */
  cellPadX: 8,
  cellPadY: 6,
  /** a picture that wasn't found */
  missingImage: 44,
  blocks: {
    p: { size: 16, line: 24, weight: 400, gap: 2 },
    ul: { size: 16, line: 24, weight: 400, gap: 2 },
    ol: { size: 16, line: 24, weight: 400, gap: 2 },
    todo: { size: 16, line: 24, weight: 400, gap: 2 },
    quote: { size: 16, line: 24, weight: 400, gap: 6 },
    h1: { size: 24, line: 32, weight: 700, gap: 8 },
    h2: { size: 19, line: 26, weight: 700, gap: 10 },
    h3: { size: 17, line: 24, weight: 700, gap: 8 },
    code: { size: 14, line: 20, weight: 400, gap: 8 },
    table: { size: 14, line: 20, weight: 400, gap: 8 },
    hr: { size: 16, line: 17, weight: 400, gap: 4 },
    image: { size: 14, line: 20, weight: 400, gap: 8 },
  } as Record<
    CardBlockType,
    { size: number; line: number; weight: number; gap: number }
  >,
};

export const CARD_COLORS = {
  bg: "#ffffff",
  fg: "#1e1e1e",
  muted: "#6b6b76",
  line: "#e1e1ea",
  head: "#f6f6fa",
  accent: "#6965db",
  code: "#f2f2f7",
  box: "#b9b9c8",
  quote: "#55555f",
  quoteBar: "#d4d4de",
  link: "#4f4bc4",
};

/** the colors of a block of code's parts (`highlightCode`) */
export const CODE_COLORS: Record<CodeTokenKind, string> = {
  plain: CARD_COLORS.fg,
  keyword: "#c42b4f",
  string: "#1d6b3a",
  comment: "#7c7c88",
  number: "#0b5cad",
  function: "#7a3fb8",
  property: "#0b5cad",
};

/** the width of a text in a font (CSS `font` shorthand) */
export type MeasureText = (text: string, font: string) => number;

let measureCanvas: CanvasRenderingContext2D | null = null;
export const measureTextWithCanvas: MeasureText = (text, font) => {
  measureCanvas ??= document.createElement("canvas").getContext("2d");
  if (!measureCanvas) {
    return text.length * 8;
  }
  measureCanvas.font = font;
  return measureCanvas.measureText(text).width;
};

/** splits a text into the lines that fit in `width` */
export const wrapText = (
  text: string,
  width: number,
  font: string,
  measure: MeasureText,
): string[] => {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(?<= )/)) {
      if (measure(line + word, font) <= width || !line) {
        line += word;
      } else {
        lines.push(line.trimEnd());
        line = word;
      }
      // a word longer than the line is broken where it no longer fits
      while (measure(line.trimEnd(), font) > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut), font) > width) {
          cut--;
        }
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
};

/** a run of text and how it's drawn */
type DrawRun = InlineRun & { color?: string };

/** the base of a block's text: its size, weight, and whether it's code */
type TextBase = { size: number; weight: number; mono?: boolean };

/** a piece of a line, drawn in one font */
type Piece = { text: string; run: DrawRun; font: string; width: number };

const runFont = (run: DrawRun, base: TextBase) => {
  const mono = base.mono || run.code;
  const size = run.code && !base.mono ? base.size * 0.875 : base.size;
  const weight = run.bold ? 700 : base.weight;
  return {
    size,
    weight,
    italic: !!run.italic,
    family: mono ? CARD_MONO_FONT : CARD_FONT,
    font: `${run.italic ? "italic " : ""}${weight} ${size}px ${
      mono ? CARD_MONO_FONT : CARD_FONT
    }`,
  };
};

/** lays runs of formatted text out in lines that fit in `width` */
export const wrapRuns = (
  runs: DrawRun[],
  width: number,
  base: TextBase,
  measure: MeasureText,
): Piece[][] => {
  const lines: Piece[][] = [[]];
  let used = 0;
  const line = () => lines[lines.length - 1];
  const newLine = () => {
    lines.push([]);
    used = 0;
  };
  const add = (text: string, run: DrawRun, font: string) => {
    const pieces = line();
    const last = pieces[pieces.length - 1];
    if (last && last.run === run) {
      last.text += text;
      used -= last.width;
      last.width = measure(last.text, font);
      used += last.width;
    } else {
      const width = measure(text, font);
      pieces.push({ text, run, font, width });
      used += width;
    }
  };
  for (const run of runs) {
    const { font } = runFont(run, base);
    const parts = run.text.split("\n");
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (index > 0) {
        newLine();
      }
      for (let word of part.split(/(?<= )/)) {
        if (!word) {
          continue;
        }
        if (used && used + measure(word.trimEnd(), font) > width) {
          newLine();
          if (!base.mono) {
            word = word.trimStart();
            if (!word) {
              continue;
            }
          }
        }
        // a word longer than the line is broken where it no longer fits
        while (
          used + measure(word.trimEnd(), font) > width &&
          word.length > 1
        ) {
          let cut = word.length - 1;
          while (cut > 1 && used + measure(word.slice(0, cut), font) > width) {
            cut--;
          }
          if (used && cut <= 1) {
            newLine();
            continue;
          }
          add(word.slice(0, cut), run, font);
          newLine();
          word = word.slice(cut);
        }
        add(word, run, font);
      }
    }
  }
  return lines;
};

/** a line's width, without the spaces at its end */
const lineWidth = (pieces: Piece[], measure: MeasureText) => {
  let width = 0;
  pieces.forEach((piece, i) => {
    width +=
      i === pieces.length - 1
        ? measure(piece.text.trimEnd(), piece.font)
        : piece.width;
  });
  return width;
};

export type CardLayout = {
  height: number;
  /** the height its text needs (`height` is never less) */
  contentHeight: number;
  /** where each checklist box is, in the card's own units */
  boxes: { block: number; x: number; y: number; size: number }[];
  /** where each link is, in the card's own units (Cmd+click opens them) */
  links: {
    x: number;
    y: number;
    width: number;
    height: number;
    href: string;
  }[];
  svg: string;
};

const escapeXml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** the radius of the card's corners, in the units of its width */
export const getCardRadius = (data: CardData) =>
  data.radius ?? CARD_STYLE.radius;

/** the name of a picture's file, from its address */
const fileNameOf = (src: string) =>
  decodeURIComponent(src.split(/[?#]/)[0].split("/").pop() || src);

/** lays the card out and draws it as an SVG picture */
export const layoutCard = (
  data: CardData,
  measure: MeasureText = measureTextWithCanvas,
): CardLayout => {
  const S = { ...CARD_STYLE, radius: getCardRadius(data) };
  const C = CARD_COLORS;
  const width = data.width;
  const parts: string[] = [];
  const boxes: CardLayout["boxes"] = [];
  const links: CardLayout["links"] = [];
  let y = 0;

  /** draws lines of runs from `x`, the first line's top at `top` */
  const drawLines = (
    lines: Piece[][],
    x: number,
    top: number,
    base: TextBase,
    lineHeight: number,
    color: string,
    {
      strike = false,
      align = "left",
      room = 0,
    }: { strike?: boolean; align?: TableAlign; room?: number } = {},
  ) => {
    lines.forEach((pieces, i) => {
      const used = lineWidth(pieces, measure);
      let at =
        x +
        (align === "center"
          ? (room - used) / 2
          : align === "right"
          ? room - used
          : 0);
      const lineTop = top + i * lineHeight;
      const baseline = lineTop + (lineHeight + base.size * 0.72) / 2;
      pieces.forEach((piece, k) => {
        const { run } = piece;
        const f = runFont(run, base);
        const shown =
          k === pieces.length - 1 ? piece.text.trimEnd() : piece.text;
        const drawn = measure(shown, piece.font);
        if (run.code && !base.mono && shown.trim()) {
          parts.push(
            `<rect x="${at - 1}" y="${baseline - base.size * 0.82}" width="${
              drawn + 2
            }" height="${base.size * 1.12}" rx="4" fill="${C.code}"/>`,
          );
        }
        const fill = run.color ?? (run.href ? C.link : color);
        if (shown) {
          parts.push(
            `<text x="${at}" y="${baseline}" font-family="${escapeXml(
              f.family,
            )}" font-size="${f.size}" font-weight="${f.weight}"${
              f.italic ? ' font-style="italic"' : ""
            } fill="${fill}" xml:space="preserve">${escapeXml(shown)}</text>`,
          );
        }
        if ((run.strike || strike) && shown.trim()) {
          const lineY = baseline - base.size * 0.3;
          parts.push(
            `<line x1="${at}" y1="${lineY}" x2="${
              at + drawn
            }" y2="${lineY}" stroke="${
              strike ? C.muted : fill
            }" stroke-width="1.2"/>`,
          );
        }
        if (run.href && shown.trim()) {
          parts.push(
            `<line x1="${at}" y1="${baseline + 2.5}" x2="${at + drawn}" y2="${
              baseline + 2.5
            }" stroke="${C.link}" stroke-width="1"/>`,
          );
          links.push({
            x: at,
            y: lineTop,
            width: drawn,
            height: lineHeight,
            href: run.href,
          });
        }
        at += piece.width;
      });
    });
  };

  if (data.title) {
    const titleFont = `600 13px ${CARD_FONT}`;
    const badge = "Markdown";
    const badgeWidth = measure(badge, `400 11px ${CARD_FONT}`) + 16;
    // the header's top corners (as round as the card's, up to its height)
    const r = Math.min(S.radius, S.header, width / 2);
    parts.push(
      `<path d="M0 ${S.header}V${r}a${r} ${r} 0 0 1 ${r} -${r}H${
        width - r
      }a${r} ${r} 0 0 1 ${r} ${r}V${S.header}Z" fill="${C.head}"/>`,
      `<line x1="0" y1="${S.header}" x2="${width}" y2="${S.header}" stroke="${C.line}"/>`,
      `<g transform="translate(${S.padX - 4} 11)" fill="none" stroke="${
        C.muted
      }" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="2" width="14" height="11" rx="2"/><path d="M4 10V5.5l1.5 1.5L7 5.5V10M10 8.5l1.5 1.5L13 8.5M11.5 10V5.5"/></g>`,
      `<text x="${S.padX + 18}" y="23" font-family="${escapeXml(
        CARD_FONT,
      )}" font-size="13" font-weight="600" fill="${C.fg}">${escapeXml(
        fitText(
          data.title,
          width - S.padX * 2 - 26 - badgeWidth,
          titleFont,
          measure,
        ),
      )}</text>`,
      `<rect x="${
        width - S.padX - badgeWidth
      }" y="9" width="${badgeWidth}" height="18" rx="9" fill="none" stroke="${
        C.line
      }"/>`,
      `<text x="${
        width - S.padX - badgeWidth / 2
      }" y="22" text-anchor="middle" font-family="${escapeXml(
        CARD_FONT,
      )}" font-size="11" fill="${C.muted}">${badge}</text>`,
    );
    y = S.header;
  }

  y += S.padTop;
  const numbers = numberItems(data.blocks);
  const inner = width - S.padX * 2;
  data.blocks.forEach((block, index) => {
    const style = S.blocks[block.type];
    const base: TextBase = { size: style.size, weight: style.weight };
    const number = numbers[index];
    const level = getIndent(block);
    // where the item's marker starts (further in for a sub-item)
    const markerX = S.padX + level * S.nest;
    if (index > 0 || data.title) {
      y += style.gap;
    } else if (block.type === "code") {
      y += 2;
    }

    if (block.type === "hr") {
      const lineY = Math.round(y + style.line / 2) + 0.5;
      parts.push(
        `<line x1="${S.padX}" y1="${lineY}" x2="${
          width - S.padX
        }" y2="${lineY}" stroke="${C.line}" stroke-width="1.5"/>`,
      );
      y += style.line;
      return;
    }

    if (block.type === "image") {
      if (hasImage(block)) {
        const natural = block.imageWidth || inner;
        const shownWidth = Math.min(natural, inner);
        const shownHeight = Math.round(
          (shownWidth * (block.imageHeight || natural * 0.6)) / natural,
        );
        const clip = `fcard-img-${index}`;
        parts.push(
          `<clipPath id="${clip}"><rect x="${S.padX}" y="${y}" width="${shownWidth}" height="${shownHeight}" rx="6"/></clipPath>`,
          `<image href="${escapeXml(block.src!)}" x="${
            S.padX
          }" y="${y}" width="${shownWidth}" height="${shownHeight}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${clip})"${
            // the dark theme inverts the card's picture: its photos are
            // drawn inverted for it, so they come out as they are
            data.theme === "dark"
              ? ' style="filter: invert(100%) hue-rotate(180deg)"'
              : ""
          }/>`,
        );
        y += shownHeight;
      } else {
        const h = S.missingImage;
        const name = block.text || fileNameOf(block.src ?? "") || "imagem";
        parts.push(
          `<rect x="${S.padX + 0.5}" y="${y + 0.5}" width="${
            inner - 1
          }" height="${h - 1}" rx="6" fill="${C.head}" stroke="${
            C.line
          }" stroke-dasharray="4 3"/>`,
          `<g transform="translate(${S.padX + 12} ${
            y + h / 2 - 8
          })" fill="none" stroke="${
            C.muted
          }" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="0.5" y="1.5" width="15" height="13" rx="2"/><circle cx="5" cy="6" r="1.5"/><path d="M15.5 11l-4-4-7 7.5"/></g>`,
          `<text x="${S.padX + 36}" y="${
            y + h / 2 + 5
          }" font-family="${escapeXml(CARD_FONT)}" font-size="${
            style.size
          }" fill="${C.muted}">${escapeXml(
            fitText(
              `Imagem não encontrada: ${name}`,
              inner - 48,
              `400 ${style.size}px ${CARD_FONT}`,
              measure,
            ),
          )}</text>`,
        );
        y += h;
      }
      return;
    }

    if (block.type === "table") {
      const table = parseTable(block.text);
      if (table) {
        y += drawTable(table, y);
        return;
      }
    }

    if (block.type === "code" || block.type === "table") {
      // a table that isn't one shows as what was written
      const pad = S.codePad;
      const runs: DrawRun[] =
        block.type === "code"
          ? highlightCode(block.text, block.lang).map((token) => ({
              text: token.text,
              color: CODE_COLORS[token.kind],
              ...(token.kind === "comment" && { italic: true }),
            }))
          : [{ text: block.text }];
      const codeBase = { ...base, mono: true };
      const lines = wrapRuns(runs, inner - pad * 2, codeBase, measure);
      const blockHeight = lines.length * style.line + pad * 2;
      parts.push(
        `<rect x="${S.padX}" y="${y}" width="${inner}" height="${blockHeight}" rx="8" fill="${C.code}"/>`,
      );
      if (block.lang && block.type === "code") {
        parts.push(
          `<text x="${width - S.padX - 8}" y="${
            y + 14
          }" text-anchor="end" font-family="${escapeXml(
            CARD_FONT,
          )}" font-size="10" fill="${C.muted}">${escapeXml(block.lang)}</text>`,
        );
      }
      drawLines(lines, S.padX + pad, y + pad, codeBase, style.line, C.fg);
      y += blockHeight;
      return;
    }

    const isQuote = block.type === "quote";
    const left = isListType(block.type)
      ? markerX + S.indent
      : isQuote
      ? S.padX + S.quoteIndent
      : S.padX;
    const lines = wrapRuns(
      parseInline(block.text),
      width - left - S.padX,
      base,
      measure,
    );
    const blockHeight = lines.length * style.line;
    const done = block.type === "todo" && !!block.done;
    const color = done ? C.muted : isQuote ? C.quote : C.fg;
    const firstMiddle = y + style.line / 2;
    const baseline0 = y + (style.line + style.size * 0.72) / 2;

    if (isQuote) {
      parts.push(
        `<rect x="${S.padX + 1}" y="${y + 2}" width="3" height="${
          blockHeight - 4
        }" rx="1.5" fill="${C.quoteBar}"/>`,
      );
    } else if (block.type === "ul") {
      const shape = getBulletShape(level);
      parts.push(
        shape === "square"
          ? `<rect x="${markerX + 7.6}" y="${
              firstMiddle - 2.4
            }" width="4.8" height="4.8" fill="${C.fg}"/>`
          : shape === "circle"
          ? `<circle cx="${
              markerX + 10
            }" cy="${firstMiddle}" r="2" fill="none" stroke="${
              C.fg
            }" stroke-width="1.2"/>`
          : `<circle cx="${markerX + 10}" cy="${firstMiddle}" r="2.6" fill="${
              C.fg
            }"/>`,
      );
    } else if (block.type === "ol") {
      parts.push(
        `<text x="${markerX + 2}" y="${baseline0}" font-family="${escapeXml(
          CARD_FONT,
        )}" font-size="${style.size}" fill="${C.fg}">${number}.</text>`,
      );
    } else if (block.type === "todo") {
      const bx = markerX + 2;
      const by = firstMiddle - S.box / 2;
      boxes.push({ block: index, x: bx, y: by, size: S.box });
      parts.push(
        block.done
          ? `<rect x="${bx}" y="${by}" width="${S.box}" height="${
              S.box
            }" rx="4" fill="${C.accent}"/><path d="M${bx + 4} ${
              by + 8.4
            }l2.8 2.8 5.2 -5.8" fill="none" stroke="${
              C.bg
            }" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
          : `<rect x="${bx + 0.75}" y="${by + 0.75}" width="${
              S.box - 1.5
            }" height="${S.box - 1.5}" rx="3.5" fill="none" stroke="${
              C.box
            }" stroke-width="1.5"/>`,
      );
    }
    drawLines(lines, left, y, base, style.line, color, { strike: done });
    y += blockHeight;
  });

  /** draws a table at `top`, its height */
  function drawTable(
    table: NonNullable<ReturnType<typeof parseTable>>,
    top: number,
  ) {
    const style = S.blocks.table;
    const base: TextBase = { size: style.size, weight: 400 };
    const headBase: TextBase = { size: style.size, weight: 700 };
    const columns = table.header.length;
    const rows = [table.header, ...table.rows];
    const cellRuns = rows.map((row) => row.map((cell) => parseInline(cell)));
    const padX = S.cellPadX;
    // each column as wide as its widest cell on one line, while they fit
    const natural = Array.from(
      { length: columns },
      (_, c) =>
        Math.max(
          ...cellRuns.map((row, r) =>
            wrapRuns(row[c], Infinity, r ? base : headBase, measure).reduce(
              (most, line) => Math.max(most, lineWidth(line, measure)),
              0,
            ),
          ),
        ) +
        padX * 2 +
        1,
    );
    let widths = natural.map((w) => Math.max(w, 36));
    const total = widths.reduce((sum, w) => sum + w, 0);
    if (total > inner) {
      // the narrow columns keep their width, the wide ones share the rest
      const fair = inner / columns;
      const narrow = widths.filter((w) => w <= fair);
      const rest = inner - narrow.reduce((sum, w) => sum + w, 0);
      const wide = widths.filter((w) => w > fair).reduce((s, w) => s + w, 0);
      widths = widths.map((w) =>
        w <= fair ? w : Math.max(36, Math.floor((rest * w) / wide)),
      );
    }
    const tableWidth = Math.min(
      inner,
      widths.reduce((sum, w) => sum + w, 0),
    );
    const laid = cellRuns.map((row, r) =>
      row.map((runs, c) =>
        wrapRuns(runs, widths[c] - padX * 2, r ? base : headBase, measure),
      ),
    );
    const heights = laid.map(
      (row) =>
        Math.max(1, ...row.map((lines) => lines.length)) * style.line +
        S.cellPadY * 2,
    );
    const height = heights.reduce((sum, h) => sum + h, 0);
    const clip = `fcard-table-${top}`;
    const x0 = S.padX;
    parts.push(
      `<clipPath id="${clip}"><rect x="${x0}" y="${top}" width="${tableWidth}" height="${height}" rx="6"/></clipPath>`,
      `<g clip-path="url(#${clip})">`,
      `<rect x="${x0}" y="${top}" width="${tableWidth}" height="${heights[0]}" fill="${C.head}"/>`,
    );
    let rowTop = top;
    laid.forEach((row, r) => {
      if (r > 0) {
        parts.push(
          `<line x1="${x0}" y1="${rowTop}" x2="${
            x0 + tableWidth
          }" y2="${rowTop}" stroke="${C.line}"/>`,
        );
      }
      let cellX = x0;
      row.forEach((lines, c) => {
        if (c > 0 && r === 0) {
          parts.push(
            `<line x1="${cellX}" y1="${top}" x2="${cellX}" y2="${
              top + height
            }" stroke="${C.line}"/>`,
          );
        }
        drawLines(
          lines,
          cellX + padX,
          rowTop + S.cellPadY,
          r ? base : headBase,
          style.line,
          C.fg,
          { align: table.align[c], room: widths[c] - padX * 2 },
        );
        cellX += widths[c];
      });
      rowTop += heights[r];
    });
    parts.push(
      "</g>",
      `<rect x="${x0 + 0.5}" y="${top + 0.5}" width="${
        tableWidth - 1
      }" height="${height - 1}" rx="6" fill="none" stroke="${C.line}"/>`,
    );
    return height;
  }

  y += S.padBottom;
  const contentHeight = Math.max(Math.ceil(y), data.title ? S.header + 40 : 48);
  const height = Math.max(contentHeight, Math.round(data.height ?? 0));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0.5" y="0.5" width="${
    width - 1
  }" height="${height - 1}" rx="${S.radius}" fill="${C.bg}" stroke="${
    C.line
  }"/>${parts.join("")}</svg>`;
  return { height, contentHeight, boxes, links, svg };
};

/** shortens a text with "…" to fit in `width` */
const fitText = (
  text: string,
  width: number,
  font: string,
  measure: MeasureText,
) => {
  if (measure(text, font) <= width) {
    return text;
  }
  let end = text.length;
  while (end > 1 && measure(`${text.slice(0, end)}…`, font) > width) {
    end--;
  }
  return `${text.slice(0, end)}…`;
};

export const svgToDataURL = (svg: string) => {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`;
};
