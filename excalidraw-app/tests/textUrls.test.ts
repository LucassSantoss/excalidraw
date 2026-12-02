import { getTextLinkRanges, newTextElement } from "@excalidraw/element";

import {
  createNoteLinkIndex,
  getElementTextLinks,
  noteLinkStore,
} from "../notes/noteLinks";
import {
  findElementTextUrls,
  findTextUrls,
  openInBrowser,
  toWebUrl,
} from "../notes/textUrls";

/** web addresses written in a drawing: links that open in the browser */

// eslint-disable-next-line no-script-url
const JAVASCRIPT_URL = "javascript:alert(1)";

const found = (text: string) =>
  findTextUrls(text).map(({ start, end, url }) => ({
    text: text.slice(start, end),
    url,
  }));

describe("findTextUrls", () => {
  it("finds http and https addresses", () => {
    expect(
      found("ver https://github.com/excalidraw/excalidraw amanhã"),
    ).toEqual([
      {
        text: "https://github.com/excalidraw/excalidraw",
        url: "https://github.com/excalidraw/excalidraw",
      },
    ]);
    expect(found("http://example.com/a?b=1&c=2#d")).toEqual([
      {
        text: "http://example.com/a?b=1&c=2#d",
        url: "http://example.com/a?b=1&c=2#d",
      },
    ]);
  });

  it("opens www. addresses with https", () => {
    expect(found("site: www.example.com.br/pagina")).toEqual([
      {
        text: "www.example.com.br/pagina",
        url: "https://www.example.com.br/pagina",
      },
    ]);
  });

  it("leaves out punctuation and brackets around the address", () => {
    expect(found("Veja https://example.com.")).toEqual([
      { text: "https://example.com", url: "https://example.com/" },
    ]);
    expect(found("(ver https://example.com/a), depois")).toEqual([
      { text: "https://example.com/a", url: "https://example.com/a" },
    ]);
    expect(found("https://en.wikipedia.org/wiki/Java_(linguagem)!")).toEqual([
      {
        text: "https://en.wikipedia.org/wiki/Java_(linguagem)",
        url: "https://en.wikipedia.org/wiki/Java_(linguagem)",
      },
    ]);
  });

  it("finds several, one per line too", () => {
    expect(
      found("https://a.com e https://b.com\nwww.c.com").map((u) => u.text),
    ).toEqual(["https://a.com", "https://b.com", "www.c.com"]);
  });

  it("ignores what isn't a web address", () => {
    expect(found("ftp://example.com file:///etc/hosts")).toEqual([]);
    expect(found("https:// e www. e https://x")).toEqual([]);
    expect(found(`xwww.example.com e ${JAVASCRIPT_URL}`)).toEqual([]);
    expect(found("email@example.com")).toEqual([]);
  });
});

describe("toWebUrl", () => {
  it("accepts web addresses, with or without the scheme", () => {
    expect(toWebUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(toWebUrl(" github.com/x ")).toBe("https://github.com/x");
    expect(toWebUrl("http://localhost:3000/")).toBe("http://localhost:3000/");
  });

  it("refuses anything else", () => {
    for (const link of [
      "",
      "about:blank",
      JAVASCRIPT_URL,
      "file:///etc/hosts",
      "mailto:a@b.com",
      "notes",
      "https://exa mple.com",
    ]) {
      expect(toWebUrl(link)).toBe(null);
    }
  });
});

describe("findElementTextUrls", () => {
  it("finds an address wrapped onto several lines", () => {
    const original = "ver https://github.com/excalidraw/excalidraw/pulls agora";
    const text = "ver\nhttps://github.com/excal\nidraw/excalidraw/pulls\nagora";
    const [url] = findElementTextUrls({ text, originalText: original });
    expect(url.url).toBe("https://github.com/excalidraw/excalidraw/pulls");
    expect(text.slice(url.start, url.end)).toBe(
      "https://github.com/excal\nidraw/excalidraw/pulls",
    );
  });

  it("uses the text as drawn when it isn't wrapped", () => {
    expect(
      findElementTextUrls({
        text: "a https://a.com",
        originalText: "a https://a.com",
      }),
    ).toEqual([{ start: 2, end: 15, url: "https://a.com/" }]);
  });
});

describe("getElementTextLinks", () => {
  afterEach(() => {
    noteLinkStore.setNotes([]);
  });

  it("finds web addresses and links to notes, both drawn as links", () => {
    noteLinkStore.setNotes([
      { id: "ideas", title: "Ideias", folderId: null, updatedAt: 1 },
    ]);
    const element = newTextElement({
      x: 0,
      y: 0,
      text: "@Ideias e https://example.com/@ideias",
    });
    const links = getElementTextLinks(element);
    expect(links.map((link) => link.kind)).toEqual(["note", "url"]);
    expect(links[1]).toMatchObject({
      kind: "url",
      url: "https://example.com/@ideias",
    });
    expect(getTextLinkRanges(element)).toEqual([
      { start: 0, end: 7 },
      { start: 10, end: 37 },
    ]);
    // cached per version
    expect(getElementTextLinks(element)).toBe(links);
  });

  it("draws web addresses as links before the notes are known", () => {
    noteLinkStore.setNotes([]);
    expect(createNoteLinkIndex([]).notes.size).toBe(0);
    const element = newTextElement({ x: 0, y: 0, text: "www.example.com" });
    expect(getTextLinkRanges(element)).toEqual([{ start: 0, end: 15 }]);
  });
});

describe("openInBrowser", () => {
  it("opens web addresses in a new window, nothing else", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    openInBrowser("www.example.com");
    expect(open).toHaveBeenCalledWith(
      "https://www.example.com/",
      "_blank",
      "noopener,noreferrer",
    );
    open.mockClear();
    openInBrowser(JAVASCRIPT_URL);
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
});
