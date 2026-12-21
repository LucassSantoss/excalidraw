import {
  applyPrefix,
  isCardEmpty,
  layoutCard,
  numberItems,
  parseMarkdown,
  toMarkdown,
  wrapText,
} from "../notes/formattedCard";
import { isMarkdownFile, isPdfFile } from "../notes/attachments";

import type { CardBlock, CardData, MeasureText } from "../notes/formattedCard";

// every character 8px wide, whatever the font
const measure: MeasureText = (text) => text.length * 8;

describe("prefixes typed at the start of a line", () => {
  it.each([
    ["# Ideias", "h1", "Ideias"],
    ["## Esta semana", "h2", "Esta semana"],
    ["* busca", "ul", "busca"],
    ["- busca", "ul", "busca"],
    ["1. desenhar", "ol", "desenhar"],
    ["12) testar", "ol", "testar"],
    ["[] abrir PR", "todo", "abrir PR"],
    ["[ ] abrir PR", "todo", "abrir PR"],
    ["- [ ] abrir PR", "todo", "abrir PR"],
    ["``` ", "code", ""],
  ])("%j becomes %s", (typed, type, text) => {
    expect(applyPrefix(typed)).toEqual({ type, text, done: false });
  });

  it("checked items", () => {
    expect(applyPrefix("[x] feito")).toEqual({
      type: "todo",
      text: "feito",
      done: true,
    });
  });

  it("a non-breaking space (from contenteditable) counts as a space", () => {
    expect(applyPrefix("#\u00a0")).toEqual({
      type: "h1",
      text: "",
      done: false,
    });
  });

  it.each(["#hashtag", "*negrito*", "1.5 kg", "-10%", "[link]", "texto"])(
    "%j stays plain text",
    (typed) => {
      expect(applyPrefix(typed)).toBeNull();
    },
  );
});

describe("Markdown files", () => {
  it("reads titles, lists, checklists, code and paragraphs", () => {
    const blocks = parseMarkdown(
      [
        "# Plano do TCC",
        "",
        "Entrega da **proposta**: `20/02`",
        "continua aqui",
        "",
        "## Esta semana",
        "- [x] Escolher orientador",
        "- [ ] Ler [artigos](https://exemplo.com)",
        "* item",
        "1. Introdução",
        "2. Proposta",
        "",
        "```sh",
        "yarn desktop:package",
        "  indentado",
        "```",
        "---",
        "> citação",
      ].join("\r\n"),
    );
    expect(blocks).toEqual([
      { type: "h1", text: "Plano do TCC" },
      // the marks stay: the card draws them formatted
      { type: "p", text: "Entrega da **proposta**: `20/02` continua aqui" },
      { type: "h2", text: "Esta semana" },
      { type: "todo", text: "Escolher orientador", done: true },
      {
        type: "todo",
        text: "Ler [artigos](https://exemplo.com)",
        done: false,
      },
      { type: "ul", text: "item" },
      { type: "ol", text: "Introdução" },
      { type: "ol", text: "Proposta" },
      { type: "code", text: "yarn desktop:package\n  indentado", lang: "sh" },
      { type: "hr", text: "" },
      { type: "quote", text: "citação" },
    ]);
  });

  it("reads quotes, rules, tables, pictures and deeper titles", () => {
    const blocks = parseMarkdown(
      [
        "---",
        "tags: viagem",
        "---",
        "### Roteiro",
        "#### Sábado",
        "> Lembrar de abastecer",
        "> antes da serra.",
        ">",
        "> Outra parte",
        "",
        "| Dia | Passeio |",
        "| --- | :---: |",
        "| Sábado | Teleférico |",
        "",
        "![mapa da cidade](imgs/mapa%201.png)",
        "[![logo](https://exemplo.com/logo.png)](https://exemplo.com)",
        "***",
        "Título com sublinhado",
        "===",
        "linha com quebra  ",
        "e depois",
        "- item",
        "  continua o item",
      ].join("\n"),
    );
    expect(blocks).toEqual([
      { type: "h3", text: "Roteiro" },
      { type: "h3", text: "Sábado" },
      {
        type: "quote",
        text: "Lembrar de abastecer antes da serra.\nOutra parte",
      },
      {
        type: "table",
        text: "| Dia | Passeio |\n| --- | :---: |\n| Sábado | Teleférico |",
      },
      { type: "image", text: "mapa da cidade", src: "imgs/mapa%201.png" },
      { type: "image", text: "logo", src: "https://exemplo.com/logo.png" },
      { type: "hr", text: "" },
      { type: "h1", text: "Título com sublinhado" },
      { type: "p", text: "linha com quebra\ne depois" },
      { type: "ul", text: "item continua o item" },
    ]);
  });

  it("goes back to Markdown", () => {
    const data: CardData = {
      v: 1,
      width: 440,
      blocks: parseMarkdown("# A\n- b\n1. c\n2. d\n- [x] e\n\ntexto"),
    };
    expect(toMarkdown(data)).toBe("# A\n- b\n1. c\n2. d\n- [x] e\ntexto");
  });

  it("reads sub-items from their indentation, and writes them back", () => {
    const blocks = parseMarkdown(
      [
        "- Mercado",
        "  - frutas",
        "\t- [x] banana",
        "    1. um",
        "    2. dois",
        "- Farmácia",
        "        - fundo demais vira só um nível abaixo",
        "1. Volta",
      ].join("\n"),
    );
    expect(blocks).toEqual([
      { type: "ul", text: "Mercado" },
      { type: "ul", text: "frutas", indent: 1 },
      { type: "todo", text: "banana", done: true, indent: 2 },
      { type: "ol", text: "um", indent: 2 },
      { type: "ol", text: "dois", indent: 2 },
      { type: "ul", text: "Farmácia" },
      { type: "ul", text: "fundo demais vira só um nível abaixo", indent: 1 },
      { type: "ol", text: "Volta" },
    ]);
    const markdown = toMarkdown({ v: 1, width: 440, blocks });
    expect(markdown).toBe(
      [
        "- Mercado",
        "    - frutas",
        "        - [x] banana",
        "        1. um",
        "        2. dois",
        "- Farmácia",
        "    - fundo demais vira só um nível abaixo",
        "1. Volta",
      ].join("\n"),
    );
    expect(parseMarkdown(markdown)).toEqual(blocks);
  });

  it("numbers each level on its own", () => {
    expect(
      numberItems([
        { type: "ol", text: "" },
        { type: "ol", text: "", indent: 1 },
        { type: "ol", text: "", indent: 1 },
        { type: "ol", text: "" },
        { type: "ol", text: "", indent: 1 },
        { type: "ul", text: "", indent: 1 },
        { type: "ol", text: "", indent: 1 },
        { type: "p", text: "" },
        { type: "ol", text: "" },
      ] as CardBlock[]),
    ).toEqual([1, 1, 2, 2, 1, 0, 1, 0, 1]);
  });

  it("knows the files", () => {
    const file = (name: string, type = "") => new File([""], name, { type });
    expect(isMarkdownFile(file("plano.md"))).toBe(true);
    expect(isMarkdownFile(file("NOTAS.Markdown"))).toBe(true);
    expect(isMarkdownFile(file("x", "text/markdown"))).toBe(true);
    expect(isMarkdownFile(file("foto.png", "image/png"))).toBe(false);
    expect(isPdfFile(file("lista.PDF"))).toBe(true);
    expect(isPdfFile(file("x", "application/pdf"))).toBe(true);
    expect(isPdfFile(file("cena.excalidraw"))).toBe(false);
  });
});

describe("drawing the card", () => {
  it("wraps long lines and breaks words longer than a line", () => {
    expect(wrapText("um dois tres quatro", 80, "", measure)).toEqual([
      "um dois",
      "tres",
      "quatro",
    ]);
    expect(wrapText("abcdefghijklmnop", 64, "", measure)).toEqual([
      "abcdefgh",
      "ijklmnop",
    ]);
    expect(wrapText("a\n\nb", 64, "", measure)).toEqual(["a", "", "b"]);
  });

  const card: CardData = {
    v: 1,
    width: 440,
    blocks: [
      { type: "h1", text: "Ideias" },
      { type: "todo", text: "abrir PR", done: true },
      { type: "todo", text: "testar <no> Mac & Windows" },
      { type: "ol", text: "um" },
      { type: "ol", text: "dois" },
    ],
  };

  it("grows with its content and knows where its boxes are", () => {
    const { height, boxes } = layoutCard(card, measure);
    const bigger = layoutCard(
      {
        ...card,
        blocks: [...card.blocks, { type: "p", text: "mais uma linha" }],
      },
      measure,
    );
    expect(bigger.height).toBeGreaterThan(height);
    expect(boxes.map((box) => box.block)).toEqual([1, 2]);
    expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
  });

  it("draws a valid SVG, with texts escaped and lists numbered", () => {
    const { svg } = layoutCard(card, measure);
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    const texts = Array.from(doc.querySelectorAll("text")).map(
      (t) => t.textContent,
    );
    expect(texts).toEqual(
      expect.arrayContaining(["testar <no> Mac & Windows", "1.", "2."]),
    );
  });

  it("draws sub-items further in, with their own markers", () => {
    const nested = (indent: number): CardData => ({
      v: 1,
      width: 440,
      blocks: [
        { type: "ul", text: "a" },
        { type: "todo", text: "b", indent },
        { type: "ul", text: "c", indent },
      ],
    });
    const flat = layoutCard(nested(0), measure);
    const deep = layoutCard(nested(1), measure);
    expect(deep.boxes[0].x - flat.boxes[0].x).toBe(24);
    const doc = new DOMParser().parseFromString(deep.svg, "image/svg+xml");
    const textX = (text: string) =>
      Number(
        Array.from(doc.querySelectorAll("text"))
          .find((t) => t.textContent === text)
          ?.getAttribute("x"),
      );
    expect(textX("c") - textX("a")).toBe(24);
    // a ring at the second level
    expect(doc.querySelector('circle[fill="none"]')).not.toBeNull();
  });

  it("an empty card", () => {
    expect(isCardEmpty({ v: 1, width: 440, blocks: [] })).toBe(true);
    expect(
      isCardEmpty({ v: 1, width: 440, blocks: [{ type: "p", text: "  " }] }),
    ).toBe(true);
    expect(isCardEmpty(card)).toBe(false);
  });
});
