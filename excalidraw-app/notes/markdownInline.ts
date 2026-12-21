/**
 * The parts of Markdown inside a line of a formatted text card: bold,
 * italics, strikethrough, code and links (`**bold**`, `*italics*`,
 * `~~struck~~`, `` `code` ``, `[text](https://…)`), the cells of a table,
 * and the colors of a block of code. The card keeps its text as Markdown
 * (the editor shows the marks) and draws it formatted.
 */
import { findTextUrls } from "./textUrls";

/** a piece of a line with one formatting */
export type InlineRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** a link: where it goes */
  href?: string;
};

type Style = Omit<InlineRun, "text">;

const ESCAPABLE = "\\`*_{}[]()#+-.!~|<>";

/** the address of a link written `[text](address "title")` */
const linkTarget = (raw: string) =>
  raw
    .trim()
    .replace(/^<(.*)>$/, "$1")
    .replace(/\s+("[^"]*"|'[^']*')$/, "")
    .trim();

/** the index of the `]` closing the `[` at `start`, nested brackets aside */
const closingBracket = (text: string, start: number) => {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
    } else if (char === "[") {
      depth++;
    } else if (char === "]" && --depth === 0) {
      return i;
    }
  }
  return -1;
};

/** the index of the `)` closing the `(` at `start` */
const closingParen = (text: string, start: number) => {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
    } else if (char === "(") {
      depth++;
    } else if (char === ")" && --depth === 0) {
      return i;
    }
  }
  return -1;
};

const isWordChar = (char: string | undefined) =>
  !!char && /[\p{L}\p{N}]/u.test(char);

/**
 * where an emphasis opened at `start` with `marker` closes: the next run of
 * the same marker not preceded by a space (with `_`, not inside a word)
 */
const closingMarker = (text: string, start: number, marker: string) => {
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === "`") {
      // code spans hide what's inside them
      const ticks = text.slice(i).match(/^`+/)![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > 0) {
        i = end + ticks.length - 1;
      }
      continue;
    }
    if (
      text.startsWith(marker, i) &&
      i > start &&
      !/\s/.test(text[i - 1]) &&
      // a longer run of the same character is another marker
      text[i + marker.length] !== marker[0] &&
      !(marker[0] === "_" && isWordChar(text[i + marker.length]))
    ) {
      return i;
    }
  }
  return -1;
};

/** the formatted runs of a line of Markdown */
export const parseInline = (text: string, style: Style = {}): InlineRun[] => {
  const runs: InlineRun[] = [];
  let plain = "";
  const pushPlain = () => {
    if (plain) {
      // addresses written as such are links too
      let at = 0;
      if (!style.href && !style.code) {
        for (const url of findTextUrls(plain)) {
          if (url.start > at) {
            runs.push({ ...style, text: plain.slice(at, url.start) });
          }
          runs.push({
            ...style,
            text: plain.slice(url.start, url.end),
            href: url.url,
          });
          at = url.end;
        }
      }
      if (at < plain.length) {
        runs.push({ ...style, text: plain.slice(at) });
      }
      plain = "";
    }
  };
  const push = (inner: InlineRun[]) => {
    pushPlain();
    runs.push(...inner);
  };

  for (let i = 0; i < text.length; ) {
    const char = text[i];
    const rest = text.slice(i);

    if (char === "\\" && ESCAPABLE.includes(text[i + 1] ?? "")) {
      plain += text[i + 1];
      i += 2;
      continue;
    }

    if (char === "`") {
      const ticks = rest.match(/^`+/)![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (end > 0 && text[end + ticks.length] !== "`") {
        let code = text.slice(i + ticks.length, end);
        if (/^ .* $/.test(code) && code.trim()) {
          code = code.slice(1, -1);
        }
        push([{ ...style, text: code, code: true }]);
        i = end + ticks.length;
        continue;
      }
      plain += ticks;
      i += ticks.length;
      continue;
    }

    // ![alt](image) inside a line: its description
    if (char === "!" && text[i + 1] === "[") {
      const close = closingBracket(text, i + 1);
      if (close > 0 && text[close + 1] === "(") {
        const end = closingParen(text, close + 1);
        if (end > 0) {
          push(parseInline(text.slice(i + 2, close), style));
          i = end + 1;
          continue;
        }
      }
    }

    if (char === "[") {
      const close = closingBracket(text, i);
      if (close > 0 && text[close + 1] === "(") {
        const end = closingParen(text, close + 1);
        if (end > 0) {
          const href = linkTarget(text.slice(close + 2, end));
          push(
            parseInline(text.slice(i + 1, close), {
              ...style,
              ...(href && { href }),
            }),
          );
          i = end + 1;
          continue;
        }
      }
    }

    if (char === "<") {
      const match = rest.match(/^<((?:https?:\/\/|mailto:)[^>\s]+)>/i);
      if (match) {
        push([{ ...style, text: match[1], href: match[1] }]);
        i += match[0].length;
        continue;
      }
    }

    if (char === "~" && rest.startsWith("~~") && !/^~~\s/.test(rest)) {
      const end = closingMarker(text, i + 2, "~~");
      if (end > 0) {
        push(parseInline(text.slice(i + 2, end), { ...style, strike: true }));
        i = end + 2;
        continue;
      }
    }

    if (char === "*" || char === "_") {
      const marker = rest.match(char === "*" ? /^\*+/ : /^_+/)![0];
      const size = Math.min(marker.length, 3);
      const opener = marker.slice(0, size);
      const canOpen =
        !/^\s/.test(text[i + marker.length] ?? " ") &&
        !(char === "_" && isWordChar(text[i - 1]));
      if (canOpen && marker.length <= 3) {
        const end = closingMarker(text, i + size, opener);
        if (end > 0) {
          const inner = text.slice(i + size, end);
          push(
            parseInline(inner, {
              ...style,
              ...(size !== 1 && { bold: true }),
              ...(size !== 2 && { italic: true }),
            }),
          );
          i = end + size;
          continue;
        }
      }
      plain += marker;
      i += marker.length;
      continue;
    }

    plain += char;
    i++;
  }
  pushPlain();
  // neighbors with the same formatting are one run
  return runs.reduce<InlineRun[]>((merged, run) => {
    const last = merged[merged.length - 1];
    if (
      last &&
      !!last.bold === !!run.bold &&
      !!last.italic === !!run.italic &&
      !!last.strike === !!run.strike &&
      !!last.code === !!run.code &&
      last.href === run.href
    ) {
      last.text += run.text;
    } else if (run.text) {
      merged.push({ ...run });
    }
    return merged;
  }, []);
};

/** a line of Markdown as plain text, without its marks */
export const inlineToPlain = (text: string) =>
  parseInline(text)
    .map((run) => run.text)
    .join("");

// ---------------------------------------------------------------------------
// tables

export type TableAlign = "left" | "center" | "right";

export type ParsedTable = {
  header: string[];
  align: TableAlign[];
  rows: string[][];
};

/** the cells of a row of a table (`| a | b |`), `\|` and code kept */
export const splitTableRow = (line: string) => {
  let row = line.trim();
  if (row.startsWith("|")) {
    row = row.slice(1);
  }
  if (row.endsWith("|") && !row.endsWith("\\|")) {
    row = row.slice(0, -1);
  }
  const cells: string[] = [];
  let cell = "";
  let inCode = false;
  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === "\\" && row[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (char === "`") {
      inCode = !inCode;
      cell += char;
    } else if (char === "|" && !inCode) {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
};

/** the line under a table's header: `| --- | :---: | ---: |` */
export const isTableSeparator = (line: string) =>
  /\|/.test(line) || /-/.test(line)
    ? /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line)
    : false;

/** a table written in Markdown (its header, separator and rows) */
export const parseTable = (markdown: string): ParsedTable | null => {
  const lines = markdown.split("\n").filter((line) => line.trim());
  if (lines.length < 2 || !isTableSeparator(lines[1])) {
    return null;
  }
  const header = splitTableRow(lines[0]);
  const align = splitTableRow(lines[1]).map((cell): TableAlign => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    return left && right ? "center" : right ? "right" : "left";
  });
  const columns = header.length;
  const fit = (cells: string[]) =>
    Array.from({ length: columns }, (_, i) => cells[i] ?? "");
  return {
    header,
    align: Array.from({ length: columns }, (_, i) => align[i] ?? "left"),
    rows: lines.slice(2).map((line) => fit(splitTableRow(line))),
  };
};

// ---------------------------------------------------------------------------
// colors of code

export type CodeTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "function"
  | "property";

export type CodeToken = { text: string; kind: CodeTokenKind };

const KEYWORDS = new Set(
  // JavaScript, TypeScript, Python, Java, C#, Go, Rust, shell, SQL...
  (
    "abstract and as async await break case catch class const continue def " +
    "default del delete do elif else enum except export extends false final " +
    "finally fn for foreach from func function go if impl implements import " +
    "in instanceof interface is lambda let loop match mod module mut namespace " +
    "new nil none not null or package pass private protected pub public raise " +
    "readonly return self static struct super switch this throw throws trait " +
    "true try type typeof undefined unsafe use using val var void while with " +
    "yield then fi done esac echo local int float double bool boolean string " +
    "char long short byte unsigned select where insert update set values into " +
    "create table drop alter join on group by order limit having"
  ).split(" "),
);

const HASH_COMMENTS = new Set([
  "py",
  "python",
  "sh",
  "bash",
  "zsh",
  "shell",
  "ruby",
  "rb",
  "yaml",
  "yml",
  "toml",
  "r",
  "perl",
  "dockerfile",
  "make",
  "makefile",
  "ini",
  "conf",
]);

/** the pieces of a block of code with what each one is, for its colors */
export const highlightCode = (code: string, lang = ""): CodeToken[] => {
  const language = lang.toLowerCase();
  const hashComments = HASH_COMMENTS.has(language);
  const sqlLike = ["sql", "lua", "haskell", "hs"].includes(language);
  const tokens: CodeToken[] = [];
  const push = (text: string, kind: CodeTokenKind) => {
    const last = tokens[tokens.length - 1];
    if (last && last.kind === kind) {
      last.text += text;
    } else if (text) {
      tokens.push({ text, kind });
    }
  };
  const pattern = new RegExp(
    [
      "(\\/\\*[\\s\\S]*?(?:\\*\\/|$))", // 1 block comment
      hashComments ? "(#[^\\n]*)" : "(\\/\\/[^\\n]*)", // 2 line comment
      sqlLike ? "(--[^\\n]*)" : "(<!--[\\s\\S]*?(?:-->|$))", // 3
      "(\"(?:\\\\.|[^\"\\\\\\n])*\"?|'(?:\\\\.|[^'\\\\\\n])*'?|`(?:\\\\.|[^`\\\\])*`?)", // 4 string
      "(\\b(?:0x[\\da-fA-F]+|\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b)", // 5 number
      "([A-Za-z_$][\\w$]*)", // 6 word
    ].join("|"),
    "g",
  );
  let at = 0;
  for (const match of code.matchAll(pattern)) {
    const index = match.index ?? 0;
    push(code.slice(at, index), "plain");
    const [text, block, line, other, string, number, word] = match;
    if (block || line || other) {
      push(text, "comment");
    } else if (string) {
      // a JSON key ("name": ...) is a property
      const after = code.slice(index + text.length).match(/^\s*:/);
      push(text, after && text.startsWith('"') ? "property" : "string");
    } else if (number) {
      push(text, "number");
    } else if (word) {
      const next = code[index + text.length];
      push(
        text,
        KEYWORDS.has(language === "sql" ? word.toLowerCase() : word)
          ? "keyword"
          : next === "("
          ? "function"
          : "plain",
      );
    }
    at = index + text.length;
  }
  push(code.slice(at), "plain");
  return tokens;
};
