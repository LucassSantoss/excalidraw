/**
 * Formatted text cards: a card in a note with titles, lists, numbered lists,
 * clickable checklists and code, written with Markdown-like prefixes ("# ",
 * "* ", "1. ", "[] ") or made from a dropped .md file.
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

export const CARD_KEY = "excalidrawNotesCard";

export type CardBlockType = "p" | "h1" | "h2" | "ul" | "ol" | "todo" | "code";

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
};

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
  !data.title && data.blocks.every((block) => !block.text.trim());

// ---------------------------------------------------------------------------
// prefixes typed at the start of a line

type PrefixRule = { pattern: RegExp; type: CardBlockType; done?: boolean };

const PREFIX_RULES: PrefixRule[] = [
  { pattern: /^## /, type: "h2" },
  { pattern: /^# /, type: "h1" },
  { pattern: /^[-*] ?\[ ?\] /, type: "todo" },
  { pattern: /^[-*] ?\[[xX]\] /, type: "todo", done: true },
  { pattern: /^\[ ?\] /, type: "todo" },
  { pattern: /^\[[xX]\] /, type: "todo", done: true },
  { pattern: /^[-*] /, type: "ul" },
  { pattern: /^\d+[.)] /, type: "ol" },
  { pattern: /^``` ?/, type: "code" },
];

/**
 * the formatting a line of plain text asks for with its prefix ("# " a
 * title, "* " or "- " a list, "1. " a numbered list, "[] " a checklist item,
 * "```" code), and its text without the prefix
 */
export const applyPrefix = (
  text: string,
): { type: CardBlockType; text: string; done: boolean } | null => {
  const normalized = text.replace(/\u00a0/g, " ");
  for (const rule of PREFIX_RULES) {
    const match = normalized.match(rule.pattern);
    if (match) {
      if (rule.type === "code" && !/^```( |$)/.test(normalized)) {
        continue;
      }
      return {
        type: rule.type,
        text: normalized.slice(match[0].length),
        done: !!rule.done,
      };
    }
  }
  return null;
};

// ---------------------------------------------------------------------------
// Markdown files

/** removes the inline marks a card doesn't draw (bold, italics, links...) */
const stripInline = (text: string) =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();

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
  const endParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "p", text: stripInline(paragraph.join(" ")) });
      paragraph = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      endParagraph();
      listColumns.length = 0;
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) {
        code.push(lines[i]);
      }
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    if (!line.trim()) {
      endParagraph();
      continue;
    }
    // front matter, rules and tables' separator lines say nothing to show
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      endParagraph();
      continue;
    }
    let match = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (match) {
      endParagraph();
      listColumns.length = 0;
      blocks.push({
        type: match[1].length === 1 ? "h1" : "h2",
        text: stripInline(match[2]),
      });
      continue;
    }
    match = line.match(/^\s*[-*+]\s+\[( |x|X)?\]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({
        type: "todo",
        text: stripInline(match[2]),
        done: /x/i.test(match[1] ?? ""),
        ...levelOf(line),
      });
      continue;
    }
    match = line.match(/^\s*[-*+]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({
        type: "ul",
        text: stripInline(match[1]),
        ...levelOf(line),
      });
      continue;
    }
    match = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (match) {
      endParagraph();
      blocks.push({
        type: "ol",
        text: stripInline(match[1]),
        ...levelOf(line),
      });
      continue;
    }
    match = line.match(/^\s*>\s?(.*)$/);
    listColumns.length = 0;
    paragraph.push(match ? match[1] : line.trim());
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
        case "ul":
          return `${nest}- ${block.text}`;
        case "ol":
          return `${nest}${numbers[index]}. ${block.text}`;
        case "todo":
          return `${nest}- [${block.done ? "x" : " "}] ${block.text}`;
        case "code":
          return `\`\`\`\n${block.text}\n\`\`\``;
        default:
          return block.text;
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
  blocks: {
    p: { size: 16, line: 24, weight: 400, gap: 2 },
    ul: { size: 16, line: 24, weight: 400, gap: 2 },
    ol: { size: 16, line: 24, weight: 400, gap: 2 },
    todo: { size: 16, line: 24, weight: 400, gap: 2 },
    h1: { size: 24, line: 32, weight: 700, gap: 8 },
    h2: { size: 19, line: 26, weight: 700, gap: 10 },
    code: { size: 14, line: 20, weight: 400, gap: 8 },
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

const fontOf = (type: CardBlockType) => {
  const style = CARD_STYLE.blocks[type];
  return `${style.weight} ${style.size}px ${
    type === "code" ? CARD_MONO_FONT : CARD_FONT
  }`;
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

export type CardLayout = {
  height: number;
  /** the height its text needs (`height` is never less) */
  contentHeight: number;
  /** where each checklist box is, in the card's own units */
  boxes: { block: number; x: number; y: number; size: number }[];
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
  let y = 0;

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
  data.blocks.forEach((block, index) => {
    const style = S.blocks[block.type];
    const font = fontOf(block.type);
    const number = numbers[index];
    const level = getIndent(block);
    // where the item's marker starts (further in for a sub-item)
    const markerX = S.padX + level * S.nest;
    if (index > 0 || data.title) {
      y += style.gap;
    } else if (block.type === "code") {
      y += 2;
    }
    const left = isListType(block.type) ? markerX + S.indent : S.padX;
    const innerPad = block.type === "code" ? S.codePad : 0;
    const textWidth = width - left - S.padX - innerPad * 2;
    const lines = wrapText(block.text, textWidth, font, measure);
    const blockHeight = lines.length * style.line + innerPad * 2;
    const color = block.type === "todo" && block.done ? C.muted : C.fg;
    const baseline = (line: number) =>
      y + innerPad + line * style.line + (style.line + style.size * 0.72) / 2;

    if (block.type === "code") {
      parts.push(
        `<rect x="${S.padX}" y="${y}" width="${
          width - S.padX * 2
        }" height="${blockHeight}" rx="8" fill="${C.code}"/>`,
      );
    }
    const firstMiddle = y + style.line / 2;
    if (block.type === "ul") {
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
        `<text x="${markerX + 2}" y="${baseline(0)}" font-family="${escapeXml(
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
    lines.forEach((line, i) => {
      if (!line) {
        return;
      }
      const x = left + innerPad;
      parts.push(
        `<text x="${x}" y="${baseline(i)}" font-family="${escapeXml(
          block.type === "code" ? CARD_MONO_FONT : CARD_FONT,
        )}" font-size="${style.size}" font-weight="${
          style.weight
        }" fill="${color}" xml:space="preserve">${escapeXml(line)}</text>`,
      );
      if (block.type === "todo" && block.done) {
        const lineY = baseline(i) - style.size * 0.3;
        parts.push(
          `<line x1="${x}" y1="${lineY}" x2="${
            x + measure(line, font)
          }" y2="${lineY}" stroke="${C.muted}" stroke-width="1.2"/>`,
        );
      }
    });
    y += blockHeight;
  });
  y += S.padBottom;
  const contentHeight = Math.max(Math.ceil(y), data.title ? S.header + 40 : 48);
  const height = Math.max(contentHeight, Math.round(data.height ?? 0));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect x="0.5" y="0.5" width="${
    width - 1
  }" height="${height - 1}" rx="${S.radius}" fill="${C.bg}" stroke="${
    C.line
  }"/>${parts.join("")}</svg>`;
  return { height, contentHeight, boxes, svg };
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
