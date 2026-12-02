import {
  getTextElementLocalPoint,
  getTextLinkAtPoint,
  getTextLinkGeneration,
  getTextLinkRanges,
  getTextLinkRects,
  setTextLinkResolver,
  splitTextLinkLines,
} from "../src/textLinks";
import { newTextElement } from "../src/newElement";

import type { ExcalidrawTextElement } from "../src/types";

/** links inside texts: the resolver, how they are split into lines and
 * where they are drawn */

/** every character 10px wide */
const measure = (text: string) => text.length * 10;

const textElement = (
  text: string,
  overrides: Partial<ExcalidrawTextElement> = {},
) =>
  ({
    ...newTextElement({ x: 100, y: 50, text, fontSize: 20 }),
    width: 200,
    lineHeight: 1.25,
    ...overrides,
  } as ExcalidrawTextElement);

afterEach(() => setTextLinkResolver(null));

describe("getTextLinkRanges", () => {
  it("finds no link without a resolver", () => {
    expect(getTextLinkRanges(textElement("@a"))).toEqual([]);
  });

  it("skips texts without @ and drops invalid or overlapping ranges", () => {
    const resolver = vi.fn(() => [
      { start: 5, end: 8 },
      { start: 0, end: 3 },
      { start: 2, end: 4 },
      { start: 6, end: 99 },
      { start: 4, end: 4 },
    ]);
    setTextLinkResolver(resolver);
    expect(getTextLinkRanges(textElement("no links"))).toEqual([]);
    expect(resolver).not.toHaveBeenCalled();
    // "@ab @cd" is 7 long: [5, 8) and [6, 99) end past it
    expect(getTextLinkRanges(textElement("@ab @cd"))).toEqual([
      { start: 0, end: 3 },
    ]);
  });

  it("changes the generation each time the resolver is set", () => {
    const generation = getTextLinkGeneration();
    setTextLinkResolver(() => []);
    expect(getTextLinkGeneration()).toBe(generation + 1);
  });

  it("survives a failing resolver", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    setTextLinkResolver(() => {
      throw new Error("boom");
    });
    expect(getTextLinkRanges(textElement("@a"))).toEqual([]);
    error.mockRestore();
  });
});

describe("splitTextLinkLines", () => {
  it("splits each line into plain parts and links", () => {
    expect(
      splitTextLinkLines("see @Note one\nand @Two", [
        { start: 4, end: 13 },
        { start: 18, end: 22 },
      ]),
    ).toEqual([
      [
        { text: "see ", linkIndex: null },
        { text: "@Note one", linkIndex: 0 },
      ],
      [
        { text: "and ", linkIndex: null },
        { text: "@Two", linkIndex: 1 },
      ],
    ]);
  });

  it("splits a link wrapped onto two lines", () => {
    expect(
      splitTextLinkLines("a @Note\none b", [{ start: 2, end: 11 }]),
    ).toEqual([
      [
        { text: "a ", linkIndex: null },
        { text: "@Note", linkIndex: 0 },
      ],
      [
        { text: "one", linkIndex: 0 },
        { text: " b", linkIndex: null },
      ],
    ]);
  });

  it("keeps empty lines", () => {
    expect(splitTextLinkLines("\n@a", [{ start: 1, end: 3 }])).toEqual([
      [{ text: "", linkIndex: null }],
      [{ text: "@a", linkIndex: 0 }],
    ]);
  });
});

describe("getTextLinkRects", () => {
  it("places links by line and alignment", () => {
    const ranges = [{ start: 4, end: 6 }];
    const left = getTextLinkRects(textElement("see @a"), ranges, measure);
    expect(left).toEqual([{ index: 0, x: 40, y: 0, width: 20, height: 25 }]);

    const center = getTextLinkRects(
      textElement("x\nsee @a", { textAlign: "center" }),
      [{ start: 6, end: 8 }],
      measure,
    );
    // line 2 is 60px wide in a 200px box: starts at 70
    expect(center).toEqual([
      { index: 0, x: 110, y: 25, width: 20, height: 25 },
    ]);

    const right = getTextLinkRects(
      textElement("see @a", { textAlign: "right" }),
      ranges,
      measure,
    );
    expect(right[0].x).toBe(180);
  });
});

describe("getTextLinkAtPoint", () => {
  it("finds the link under a point, rotated elements included", () => {
    setTextLinkResolver((_, text) => {
      const start = text.indexOf("@");
      return [{ start, end: text.length }];
    });
    const element = textElement("see @a", { width: 60, height: 25 });
    const rects = getTextLinkRects(element);
    const rect = rects[0];
    const inside = {
      x: element.x + rect.x + rect.width / 2,
      y: element.y + rect.y + rect.height / 2,
    };
    expect(getTextLinkAtPoint(element, inside)?.range).toEqual({
      start: 4,
      end: 6,
    });
    expect(getTextLinkAtPoint(element, { x: element.x + 1, y: inside.y })).toBe(
      null,
    );

    // half a turn: the link is now on the left
    const rotated = { ...element, angle: Math.PI } as ExcalidrawTextElement;
    const mirrored = {
      x: element.x + element.width - (rect.x + rect.width / 2),
      y: element.y + element.height - (rect.y + rect.height / 2),
    };
    expect(getTextLinkAtPoint(rotated, mirrored)).not.toBe(null);
  });

  it("converts scene points to the element's own coordinates", () => {
    const local = getTextElementLocalPoint(
      { x: 0, y: 0, width: 100, height: 20, angle: Math.PI / 2 } as any,
      { x: 50, y: 60 },
    );
    expect(local.x).toBeCloseTo(100);
    expect(local.y).toBeCloseTo(10);
  });
});
