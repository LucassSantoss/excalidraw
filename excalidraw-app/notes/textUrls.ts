/**
 * Web addresses written in a text of a drawing (`https://…`, `http://…` or
 * `www.…`): the editor draws them as links, like the links between notes, and
 * Cmd+click (macOS) or Ctrl+click opens them in the browser (see
 * `NoteLinkComponents.tsx`).
 */

export type TextUrl = {
  /** where the address is in the text, `start` included, `end` excluded */
  start: number;
  end: number;
  /** what opens: the address as written, with `https://` before `www.` */
  url: string;
};

/** an address ends at a space, a line break or what can't be in it */
const URL_CANDIDATE = /(?:https?:\/\/|www\.)[^\s<>"'`{}|\\^]+/giu;
/** what can't end an address (`see https://example.com.`) */
const TRAILING_PUNCTUATION = /[.,;:!?'"”’»…*_~]+$/u;
const CLOSING_BRACKETS: Record<string, string> = {
  ")": "(",
  "]": "[",
};

const count = (text: string, char: string) => text.split(char).length - 1;

/** drops punctuation after the address, and a closing bracket it doesn't
 * open: `(https://example.com)`, but `https://en.wikipedia.org/wiki/A_(b)` */
const trimUrl = (candidate: string) => {
  let url = candidate;
  for (;;) {
    let trimmed = url.replace(TRAILING_PUNCTUATION, "");
    const last = trimmed.slice(-1);
    const opening = CLOSING_BRACKETS[last];
    if (opening && count(trimmed, last) > count(trimmed, opening)) {
      trimmed = trimmed.slice(0, -1);
    }
    if (trimmed === url) {
      return url;
    }
    url = trimmed;
  }
};

/** the address to open, if it's one a browser opens (`http:` or `https:`,
 * with a host) */
export const toWebUrl = (link: string): string | null => {
  const trimmed = link.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return null;
  }
  // `www.example.com`, `example.com/page`: written without the scheme
  const href = /^[a-z][a-z\d+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(href);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      // `https://x`, `www.`: a host with no dot isn't one written in a note
      // (`localhost` aside)
      (!url.hostname.includes(".") && url.hostname !== "localhost")
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
};

/** the web addresses in a text (one line or several) */
export const findTextUrls = (text: string): TextUrl[] => {
  const urls: TextUrl[] = [];
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const start = match.index!;
    // `xwww.example.com`, `foo_https://…`: not the start of an address
    if (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) {
      continue;
    }
    const written = trimUrl(match[0]);
    const url = toWebUrl(written);
    if (url) {
      urls.push({ start, end: start + written.length, url });
    }
  }
  return urls;
};

/**
 * Where each character of `original` is in `wrapped`: the same text with line
 * breaks added where it wraps (and spaces turned into line breaks or dropped
 * there). -1 for a character that isn't in it.
 */
const mapToWrappedText = (original: string, wrapped: string) => {
  const positions: number[] = [];
  let j = 0;
  for (let i = 0; i < original.length; i++) {
    const char = original[i];
    // a line break added by the wrapping
    while (j < wrapped.length && wrapped[j] !== char && wrapped[j] === "\n") {
      j++;
    }
    if (j < wrapped.length && wrapped[j] === char) {
      positions.push(j);
      j++;
    } else {
      positions.push(-1);
    }
  }
  return positions;
};

const normalizeLineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");

/**
 * The web addresses in a text element, as drawn: a long address may wrap
 * onto several lines (`text` then has line breaks `originalText` doesn't).
 */
export const findElementTextUrls = (element: {
  text: string;
  originalText?: string;
}): TextUrl[] => {
  const text = normalizeLineBreaks(element.text);
  const original = normalizeLineBreaks(element.originalText ?? text);
  if (original === text) {
    return findTextUrls(text);
  }
  const positions = mapToWrappedText(original, text);
  const urls: TextUrl[] = [];
  for (const url of findTextUrls(original)) {
    const start = positions[url.start];
    const last = positions[url.end - 1];
    if (
      start === undefined ||
      last === undefined ||
      start < 0 ||
      last < start ||
      // the address, as drawn, is the one found (line breaks aside)
      text.slice(start, last + 1).replace(/\n/g, "") !==
        original.slice(url.start, url.end)
    ) {
      continue;
    }
    urls.push({ start, end: last + 1, url: url.url });
  }
  return urls;
};

/**
 * Opens a web address in the browser: in the desktop app, the system's
 * default browser (the main process gets the new window and opens it there);
 * in a browser, a new tab.
 */
export const openInBrowser = (url: string) => {
  const webUrl = toWebUrl(url);
  if (webUrl) {
    window.open(webUrl, "_blank", "noopener,noreferrer");
  }
};
