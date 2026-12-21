/**
 * Searching notes by title and by the text written in their drawings,
 * regardless of case and accents ("reuniao" finds "Reunião").
 */

import type { NoteSummary } from "./notes.mts";

/**
 * the text inside an attachment of a drawing: a formatted text card, or a
 * page of a PDF (its text is read when the PDF is dropped, as the PDF itself
 * isn't kept)
 */
export type AttachmentText = {
  elementId: string;
  kind: "card" | "pdf";
  /** the card's title, or the PDF's file name */
  name: string | null;
  /** the PDF's page */
  page: number | null;
  text: string;
};

export type SearchableNote = {
  note: NoteSummary;
  /** the text written in the drawing (see `extractNoteText`) */
  contentText: string;
  /** the text inside its attachments (see `extractAttachmentTexts`) */
  attachmentTexts?: AttachmentText[];
};

export type SearchResult = NoteSummary & {
  /** where the query was found */
  matchedIn: "title" | "content" | "attachment" | null;
  /** an excerpt of the drawing's text around the match */
  snippet: string | null;
  /** the attachment the snippet comes from, when found in one */
  attachment?: Omit<AttachmentText, "text">;
};

const CARD_KEY = "excalidrawNotesCard";

/**
 * a card's line of Markdown as it reads (`**casaco**` → `casaco`, a link's
 * text without its address, a table's cells without the "|" between them)
 */
export const withoutMarks = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(?=\S)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_](?=\S)([^*_]+?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/gm, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, "$1")
    .replace(/\n{2,}/g, "\n")
    .trim();

/** the attachment texts saved with a note (see `extractAttachmentTexts`) */
export const parseAttachmentTexts = (json: string): AttachmentText[] => {
  try {
    const value = JSON.parse(json);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
};

/** the text of the formatted cards and PDF pages of a drawing */
export const extractAttachmentTexts = (elements: unknown[]): AttachmentText[] =>
  elements.flatMap((element): AttachmentText[] => {
    const { id, type, isDeleted, customData } = element as {
      id?: unknown;
      type?: string;
      isDeleted?: boolean;
      customData?: Record<string, any>;
    };
    if (isDeleted || type !== "image" || typeof id !== "string") {
      return [];
    }
    const card = customData?.[CARD_KEY];
    if (card && Array.isArray(card.blocks)) {
      const text = card.blocks
        .map((block: any) =>
          typeof block?.text === "string"
            ? block.type === "code"
              ? block.text
              : withoutMarks(block.text)
            : "",
        )
        .filter((line: string) => line.trim())
        .join("\n");
      // its file name, or else its first line (often its title)
      const firstLine = text.split("\n")[0]?.trim() ?? "";
      const name =
        typeof card.title === "string" && card.title
          ? card.title
          : firstLine
          ? firstLine.length > 40
            ? `${firstLine.slice(0, 39)}…`
            : firstLine
          : null;
      return text.trim() || name
        ? [{ elementId: id, kind: "card", name, page: null, text }]
        : [];
    }
    const attachment = customData?.attachment;
    if (
      attachment &&
      typeof attachment.text === "string" &&
      attachment.text.trim()
    ) {
      return [
        {
          elementId: id,
          kind: "pdf",
          name: typeof attachment.name === "string" ? attachment.name : null,
          page: typeof attachment.page === "number" ? attachment.page : null,
          text: attachment.text,
        },
      ];
    }
    return [];
  });

const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 70;

/** the text written in a drawing: its texts and frame names */
export const extractNoteText = (elements: unknown[]) =>
  elements
    .flatMap((element) => {
      const { type, isDeleted, text, originalText, name } = element as {
        type?: string;
        isDeleted?: boolean;
        text?: unknown;
        originalText?: unknown;
        name?: unknown;
      };
      if (isDeleted) {
        return [];
      }
      if (type === "text") {
        const value = originalText ?? text;
        return typeof value === "string" && value.trim() ? [value.trim()] : [];
      }
      if ((type === "frame" || type === "magicframe") && name) {
        return typeof name === "string" ? [name] : [];
      }
      return [];
    })
    .join("\n");

/**
 * lowercase, without accents, along with the position in `text` of each of
 * its characters (to cut the snippet out of the original text)
 */
const normalize = (text: string) => {
  let normalized = "";
  const positions: number[] = [];
  for (let index = 0; index < text.length; index++) {
    const part = text[index]
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
    normalized += part;
    for (let i = 0; i < part.length; i++) {
      positions.push(index);
    }
  }
  return { normalized, positions };
};

const getSnippet = (text: string, words: readonly string[]) => {
  const { normalized, positions } = normalize(text);
  for (const word of words) {
    const index = normalized.indexOf(word);
    if (index === -1) {
      continue;
    }
    let start = Math.max(0, positions[index] - SNIPPET_BEFORE);
    let end = Math.min(
      text.length,
      positions[index + word.length - 1] + 1 + SNIPPET_AFTER,
    );
    // whole words at both ends
    if (start > 0) {
      const space = text.slice(start, positions[index]).search(/\s/);
      start = space === -1 ? start : start + space + 1;
    }
    if (end < text.length) {
      const space = text.slice(0, end).search(/\s\S*$/);
      end = space > positions[index] ? space : end;
    }
    return `${start > 0 ? "…" : ""}${text
      .slice(start, end)
      .replace(/\s+/g, " ")
      .trim()}${end < text.length ? "…" : ""}`;
  }
  return null;
};

/**
 * the notes matching every word of the query, in the title or the drawing's
 * text: titles containing the query first, then titles containing its
 * words, then the others, most recently updated first within each group.
 * An empty query lists the most recently updated notes.
 */
export const searchNotes = (
  notes: readonly SearchableNote[],
  query: string,
  limit: number,
): SearchResult[] => {
  const normalizedQuery = normalize(query.trim()).normalized;
  const words = normalizedQuery.split(/\s+/).filter(Boolean);
  const byRecency = [...notes].sort(
    (a, b) => b.note.updatedAt - a.note.updatedAt,
  );

  if (!words.length) {
    return byRecency.slice(0, limit).map(({ note }) => ({
      ...note,
      matchedIn: null,
      snippet: null,
    }));
  }

  const results: (SearchResult & { rank: number })[] = [];
  for (const { note, contentText, attachmentTexts = [] } of byRecency) {
    const title = normalize(note.title).normalized;
    const content = normalize(contentText).normalized;
    const attachments = attachmentTexts.map((attachment) => ({
      attachment,
      normalized: normalize(`${attachment.name ?? ""}\n${attachment.text}`)
        .normalized,
    }));
    if (
      !words.every(
        (word) =>
          title.includes(word) ||
          content.includes(word) ||
          attachments.some(({ normalized }) => normalized.includes(word)),
      )
    ) {
      continue;
    }
    const rank = title.includes(normalizedQuery)
      ? 0
      : words.every((word) => title.includes(word))
      ? 1
      : 2;
    if (rank < 2) {
      results.push({ ...note, rank, matchedIn: "title", snippet: null });
      continue;
    }
    // the words not in the title: in the drawing's text, or else in the
    // attachment holding most of them
    const rest = words.filter((word) => !title.includes(word));
    if (rest.some((word) => content.includes(word))) {
      results.push({
        ...note,
        rank,
        matchedIn: "content",
        snippet: getSnippet(contentText, rest),
      });
      continue;
    }
    const best = attachments
      .map((entry) => ({
        ...entry,
        found: rest.filter((word) => entry.normalized.includes(word)).length,
      }))
      .sort((a, b) => b.found - a.found)[0];
    const { text, ...source } = best.attachment;
    results.push({
      ...note,
      rank,
      matchedIn: "attachment",
      snippet: getSnippet(text, rest) ?? (text ? getSnippet(text, [""]) : null),
      attachment: source,
    });
  }
  return results
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ rank, ...result }) => result);
};
