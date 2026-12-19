import {
  describeAttachment,
  describeFoundAt,
  onOpenedAtAttachment,
  setOpenedAtAttachment,
  splitByQuery,
  takeOpenedAtAttachment,
} from "../notes/attachmentSearch";

const pdf = {
  elementId: "p2",
  kind: "pdf" as const,
  name: "lista.pdf",
  page: 2,
};
const card = {
  elementId: "c",
  kind: "card" as const,
  name: "plano.md",
  page: null,
};

describe("search results found in attachments", () => {
  it("say where they were found", () => {
    expect(describeAttachment(pdf)).toBe("lista.pdf · p. 2");
    expect(describeAttachment(card)).toBe("Cartão · plano.md");
    expect(describeAttachment({ ...card, name: null })).toBe("Cartão de texto");
    expect(describeFoundAt(pdf)).toBe("Achado na página 2 de lista.pdf");
    expect(describeFoundAt(card)).toBe('Achado no cartão "plano.md"');
  });

  it("highlight the words of the query, regardless of case and accents", () => {
    expect(splitByQuery("Reunião sobre a REUNIAO", "reuniao")).toEqual([
      { text: "Reunião", match: true },
      { text: " sobre a ", match: false },
      { text: "REUNIAO", match: true },
    ]);
    expect(splitByQuery("SHA-256 e bcrypt", "bcrypt sha")).toEqual([
      { text: "SHA", match: true },
      { text: "-256 e ", match: false },
      { text: "bcrypt", match: true },
    ]);
    expect(splitByQuery("nada", "")).toEqual([{ text: "nada", match: false }]);
  });

  it("open the note at the attachment once", () => {
    setOpenedAtAttachment("n1", pdf);
    expect(takeOpenedAtAttachment("n2")).toBeNull();
    setOpenedAtAttachment("n1", pdf);
    expect(takeOpenedAtAttachment("n1")).toEqual(pdf);
    expect(takeOpenedAtAttachment("n1")).toBeNull();
  });

  it("tell a note already open that it's searched into", () => {
    const listener = vi.fn();
    const stop = onOpenedAtAttachment(listener);
    setOpenedAtAttachment("n1", card);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(takeOpenedAtAttachment("n1")).toEqual(card);
    stop();
    setOpenedAtAttachment("n1", card);
    expect(listener).toHaveBeenCalledTimes(1);
    takeOpenedAtAttachment("n1");
  });
});
