import { getFontString } from "@excalidraw/common";

import { getLineHeightInPx, getLineWidth } from "./textMeasurements";

import type { ExcalidrawTextElement } from "./types";

/**
 * Links inside the text of text elements (e.g. `@Note title` in the fork's
 * notes app): parts of the text drawn as links (colored and underlined).
 *
 * The editor doesn't know what they point to: the host app registers a
 * resolver that finds them in each text element, and handles clicks on them
 * itself (`getTextLinkRects` tells where each one is drawn). The resolver is
 * called for every text element drawn, so it should be quick (e.g. cache
 * its result per element version).
 */

/** a part of a text element's `text` (line breaks normalized to `\n`),
 * `start` included, `end` excluded */
export type TextLinkRange = { start: number; end: number };

export type TextLinkResolver = (
  element: ExcalidrawTextElement,
  /** `element.text`, with line breaks normalized to `\n` */
  text: string,
) => readonly TextLinkRange[];

/** where a link (or the part of it on one line) is drawn, relative to the
 * text element's top-left corner, before rotation */
export type TextLinkRect = {
  /** index of the link in the ranges laid out */
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** color of the links, before the dark mode filter */
export const TEXT_LINK_COLOR = "#1971c2";

let resolver: TextLinkResolver | null = null;
let generation = 0;

/**
 * Sets what finds the links in text elements (`null`: none). Elements already
 * drawn are drawn again on the next render (see `getTextLinkGeneration`), so
 * call it again whenever what the resolver finds changes.
 */
export const setTextLinkResolver = (nextResolver: TextLinkResolver | null) => {
  resolver = nextResolver;
  generation++;
};

/** changes each time the resolver is set: elements drawn with another
 * generation must be drawn again */
export const getTextLinkGeneration = () => generation;

export const normalizeTextLinkText = (text: string) =>
  text.replace(/\r\n?/g, "\n");

/** the links in the element's text, sorted and not overlapping */
export const getTextLinkRanges = (
  element: ExcalidrawTextElement,
): TextLinkRange[] => {
  if (!resolver || !element.text) {
    return [];
  }
  const text = normalizeTextLinkText(element.text);
  let ranges: TextLinkRange[];
  try {
    ranges = [...resolver(element, text)];
  } catch (error) {
    console.error("Failed to find the links of a text element", error);
    return [];
  }
  ranges.sort((a, b) => a.start - b.start);
  const valid: TextLinkRange[] = [];
  for (const range of ranges) {
    const previous = valid[valid.length - 1];
    if (
      range.start >= 0 &&
      range.end > range.start &&
      range.end <= text.length &&
      (!previous || range.start >= previous.end)
    ) {
      valid.push({ start: range.start, end: range.end });
    }
  }
  return valid;
};

/** a line of the text, split into plain parts and parts of links */
export type TextLinkLinePart = {
  text: string;
  /** index of the link in the ranges laid out (`null`: plain text) */
  linkIndex: number | null;
};

/** splits each line of the text into plain parts and parts of links */
export const splitTextLinkLines = (
  text: string,
  ranges: readonly TextLinkRange[],
): TextLinkLinePart[][] => {
  const lines = normalizeTextLinkText(text).split("\n");
  let lineStart = 0;
  return lines.map((line) => {
    const lineEnd = lineStart + line.length;
    const parts: TextLinkLinePart[] = [];
    let position = lineStart;
    ranges.forEach((range, index) => {
      const start = Math.max(range.start, lineStart);
      const end = Math.min(range.end, lineEnd);
      if (start >= end) {
        return;
      }
      if (start > position) {
        parts.push({
          text: line.slice(position - lineStart, start - lineStart),
          linkIndex: null,
        });
      }
      parts.push({
        text: line.slice(start - lineStart, end - lineStart),
        linkIndex: index,
      });
      position = end;
    });
    if (position < lineEnd || !parts.length) {
      parts.push({
        text: line.slice(position - lineStart),
        linkIndex: null,
      });
    }
    // the line break
    lineStart = lineEnd + 1;
    return parts;
  });
};

/** where a line drawn with the element's alignment starts */
export const getTextLineStartX = (
  element: Pick<ExcalidrawTextElement, "textAlign" | "width">,
  lineWidth: number,
) =>
  element.textAlign === "center"
    ? (element.width - lineWidth) / 2
    : element.textAlign === "right"
    ? element.width - lineWidth
    : 0;

/**
 * Where each link is drawn, relative to the element's top-left corner
 * (before rotation): one rectangle per line it's on.
 */
export const getTextLinkRects = (
  element: ExcalidrawTextElement,
  ranges: readonly TextLinkRange[] = getTextLinkRanges(element),
  measure: (text: string) => number = (text) =>
    getLineWidth(text, getFontString(element)),
): TextLinkRect[] => {
  if (!ranges.length) {
    return [];
  }
  const lineHeightPx = getLineHeightInPx(element.fontSize, element.lineHeight);
  const rects: TextLinkRect[] = [];
  splitTextLinkLines(element.text, ranges).forEach((parts, lineIndex) => {
    if (parts.every((part) => part.linkIndex === null)) {
      return;
    }
    let x = getTextLineStartX(
      element,
      measure(parts.map((part) => part.text).join("")),
    );
    for (const part of parts) {
      const width = measure(part.text);
      if (part.linkIndex !== null) {
        rects.push({
          index: part.linkIndex,
          x,
          y: lineIndex * lineHeightPx,
          width,
          height: lineHeightPx,
        });
      }
      x += width;
    }
  });
  return rects;
};

/** a point of the scene relative to the element's top-left corner, before
 * its rotation (the coordinates of `getTextLinkRects`) */
export const getTextElementLocalPoint = (
  element: Pick<
    ExcalidrawTextElement,
    "x" | "y" | "width" | "height" | "angle"
  >,
  point: { x: number; y: number },
) => {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  const cos = Math.cos(-element.angle);
  const sin = Math.sin(-element.angle);
  const dx = point.x - cx;
  const dy = point.y - cy;
  return {
    x: dx * cos - dy * sin + element.width / 2,
    y: dx * sin + dy * cos + element.height / 2,
  };
};

/**
 * The link of the element drawn at the given point of the scene, if any
 * (`tolerance`: in scene units, around each link).
 */
export const getTextLinkAtPoint = (
  element: ExcalidrawTextElement,
  point: { x: number; y: number },
  tolerance = 0,
): { range: TextLinkRange; index: number } | null => {
  const ranges = getTextLinkRanges(element);
  if (!ranges.length) {
    return null;
  }
  const local = getTextElementLocalPoint(element, point);
  for (const rect of getTextLinkRects(element, ranges)) {
    if (
      local.x >= rect.x - tolerance &&
      local.x <= rect.x + rect.width + tolerance &&
      local.y >= rect.y - tolerance &&
      local.y <= rect.y + rect.height + tolerance
    ) {
      return { range: ranges[rect.index], index: rect.index };
    }
  }
  return null;
};
