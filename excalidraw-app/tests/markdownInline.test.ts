import {
  highlightCode,
  inlineToPlain,
  parseInline,
  parseTable,
} from "../notes/markdownInline";
import { layoutCard } from "../notes/formattedCard";

import type { MeasureText } from "../notes/formattedCard";

const measure: MeasureText = (text) => text.length * 8;

describe("bold, italics, strikethrough, code and links", () => {
  it("reads the marks of a line", () => {
    expect(
      parseInline(
        "Levar **casaco grosso**, *luvas* e ~~guarda-chuva~~, rodar `npm start` e ver o [site](https://exemplo.com)",
      ),
    ).toEqual([
      { text: "Levar " },
      { text: "casaco grosso", bold: true },
      { text: ", " },
      { text: "luvas", italic: true },
      { text: " e " },
      { text: "guarda-chuva", strike: true },
      { text: ", rodar " },
      { text: "npm start", code: true },
      { text: " e ver o " },
      { text: "site", href: "https://exemplo.com" },
    ]);
  });

  it("nests marks, and reads ***both*** and __underscores__", () => {
    expect(parseInline("**negrito _e itálico_** ***os dois*** __b__")).toEqual([
      { text: "negrito ", bold: true },
      { text: "e itálico", bold: true, italic: true },
      { text: " " },
      { text: "os dois", bold: true, italic: true },
      { text: " " },
      { text: "b", bold: true },
    ]);
  });

  it("leaves alone what isn't a mark", () => {
    expect(inlineToPlain("2 * 3 * 4")).toBe("2 * 3 * 4");
    expect(inlineToPlain("nome_do_arquivo.md")).toBe("nome_do_arquivo.md");
    expect(inlineToPlain("\\*não é itálico\\*")).toBe("*não é itálico*");
    expect(inlineToPlain("`**dentro do código**`")).toBe(
      "**dentro do código**",
    );
    expect(inlineToPlain("**aberto sem fechar")).toBe("**aberto sem fechar");
  });

  it("makes addresses written as such links", () => {
    expect(parseInline("veja https://exemplo.com/a.")).toEqual([
      { text: "veja " },
      { text: "https://exemplo.com/a", href: "https://exemplo.com/a" },
      { text: "." },
    ]);
    expect(parseInline("<https://exemplo.com>")).toEqual([
      { text: "https://exemplo.com", href: "https://exemplo.com" },
    ]);
  });

  it("shows a picture inside a line as its description", () => {
    expect(inlineToPlain("antes ![um gato](gato.png) depois")).toBe(
      "antes um gato depois",
    );
  });
});

describe("tables", () => {
  it("reads the header, the alignment and the rows", () => {
    expect(
      parseTable(
        "| Dia | Passeio | Preço |\n|:--|:-:|--:|\n| Sábado | Tele\\|férico | `10|20` |\n| Domingo |",
      ),
    ).toEqual({
      header: ["Dia", "Passeio", "Preço"],
      align: ["left", "center", "right"],
      rows: [
        ["Sábado", "Tele|férico", "`10|20`"],
        ["Domingo", "", ""],
      ],
    });
  });

  it("isn't a table without the line under the header", () => {
    expect(parseTable("| a | b |\n| c | d |")).toBeNull();
  });
});

describe("colors of code", () => {
  it("tells keywords, strings, comments, numbers and functions apart", () => {
    const tokens = highlightCode('const total = soma(2, "três") // fim', "js");
    expect(tokens.filter((t) => t.kind !== "plain")).toEqual([
      { text: "const", kind: "keyword" },
      { text: "soma", kind: "function" },
      { text: "2", kind: "number" },
      { text: '"três"', kind: "string" },
      { text: "// fim", kind: "comment" },
    ]);
    expect(tokens.map((t) => t.text).join("")).toBe(
      'const total = soma(2, "três") // fim',
    );
  });

  it("knows the comments of each language", () => {
    expect(highlightCode("x = 1 # nota", "python").pop()).toEqual({
      text: "# nota",
      kind: "comment",
    });
    expect(highlightCode('{ "nome": "Ana" }', "json")[1]).toEqual({
      text: '"nome"',
      kind: "property",
    });
  });
});

describe("drawing the formatted card", () => {
  it("draws the marks: bold, italics, code, struck text and links", () => {
    const { svg, links } = layoutCard(
      {
        v: 1,
        width: 600,
        blocks: [
          {
            type: "p",
            text: "**forte** *leve* `cod` ~~fora~~ [site](https://exemplo.com)",
          },
        ],
      },
      measure,
    );
    expect(svg).toContain('font-weight="700"');
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain("monospace");
    expect(svg).toContain(">forte<");
    expect(svg).not.toContain("**");
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe("https://exemplo.com");
  });

  it("draws tables, rules, quotes and pictures", () => {
    const picture =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const layout = layoutCard(
      {
        v: 1,
        width: 440,
        theme: "dark",
        blocks: [
          { type: "table", text: "| a | b |\n| - | - |\n| 1 | 2 |" },
          { type: "hr", text: "" },
          { type: "quote", text: "citação" },
          {
            type: "image",
            text: "ponto",
            src: picture,
            imageWidth: 800,
            imageHeight: 400,
          },
          { type: "image", text: "", src: "falta.png" },
        ],
      },
      measure,
    );
    expect(layout.svg).toContain("<clipPath");
    // a picture no wider than the card, its proportions kept
    expect(layout.svg).toContain('width="404" height="202"');
    // drawn inverted for the dark theme, which inverts the card's picture
    expect(layout.svg).toContain("invert(100%)");
    expect(layout.svg).toContain("Imagem não encontrada: falta.png");
  });
});
