import {
  cardEdgeAt,
  MIN_CARD_WIDTH,
  resizeCardByEdge,
} from "../notes/CardEdges";
import { CARD_KEY, layoutCard } from "../notes/formattedCard";

import type { CardData, CardElement } from "../notes/formattedCard";

const data: CardData = {
  v: 1,
  width: 400,
  blocks: [
    { type: "h1", text: "Viagem" },
    {
      type: "p",
      text: "Coisas para lembrar antes de sair de casa no sábado de manhã cedo, com calma e sem esquecer nada.",
    },
    { type: "todo", text: "reservar a pousada", done: false },
  ],
};

const card = (
  overrides: Partial<CardElement> = {},
  cardData: CardData = data,
  scale = 1,
) =>
  ({
    id: "card",
    type: "image",
    x: 100,
    y: 50,
    width: cardData.width * scale,
    height: layoutCard(cardData).height * scale,
    angle: 0,
    roundness: null,
    customData: { [CARD_KEY]: cardData },
    ...overrides,
  } as unknown as CardElement);

describe("the sides of a card", () => {
  it("finds the side under the pointer, but not near the corners", () => {
    const element = card();
    expect(cardEdgeAt(element, 300, 50, 1)).toBe("n");
    expect(cardEdgeAt(element, 300, 50 + element.height + 3, 1)).toBe("s");
    expect(cardEdgeAt(element, 500, 80, 1)).toBe("e");
    expect(cardEdgeAt(element, 97, 80, 1)).toBe("w");
    // the corners stay the editor's (all of it scales)
    expect(cardEdgeAt(element, 102, 52, 1)).toBeNull();
    expect(cardEdgeAt(element, 300, 90, 1)).toBeNull();
  });

  it("changes only the width by the right side, laid out again", () => {
    const element = card();
    const { data: next, place } = resizeCardByEdge(element, "e", 300, 40);
    expect(next.width).toBe(700);
    expect(place.width).toBe(700);
    expect(place.x).toBe(100);
    expect(place.y).toBe(50);
    expect(place.height).toBe(layoutCard(next).height);
  });

  it("keeps the right side where it was when the left one moves", () => {
    const element = card();
    const { place } = resizeCardByEdge(element, "w", 100, 0);
    expect(place.x + place.width).toBe(500);
    expect(place.width).toBe(300);
  });

  it("doesn't get narrower than the minimum", () => {
    const { data: next } = resizeCardByEdge(card(), "e", -1000, 0);
    expect(next.width).toBe(MIN_CARD_WIDTH);
  });

  it("changes only the height by the bottom, never shorter than its text", () => {
    const element = card();
    const taller = resizeCardByEdge(element, "s", 0, 120);
    expect(taller.place.height).toBe(element.height + 120);
    expect(taller.place.width).toBe(element.width);
    expect(taller.data.height).toBe(element.height + 120);
    const back = resizeCardByEdge(card({}, taller.data), "s", 0, -1000);
    expect(back.place.height).toBe(element.height);
    expect(back.data.height).toBeUndefined();
  });

  it("grows upwards by the top, its bottom staying put", () => {
    const element = card();
    const { place } = resizeCardByEdge(element, "n", 0, -80);
    expect(place.y + place.height).toBe(element.y + element.height);
    expect(place.height).toBe(element.height + 80);
  });

  it("keeps the scale a card was given by its corner", () => {
    const element = card({}, data, 2);
    const { data: next, place } = resizeCardByEdge(element, "e", 200, 0);
    expect(next.width).toBe(500);
    expect(place.width / next.width).toBe(2);
    expect(place.height).toBe(layoutCard(next).height * 2);
  });

  it("keeps the opposite side of a rotated card in place", () => {
    const element = card({ angle: Math.PI / 2 } as Partial<CardElement>);
    const { place } = resizeCardByEdge(element, "e", 100, 0);
    // rotated a quarter turn, its left side (now its top) stays put
    const top = (e: { x: number; y: number; width: number; height: number }) =>
      e.y + e.height / 2 - e.width / 2;
    expect(top(place)).toBeCloseTo(top(element));
  });
});

describe("a card's height", () => {
  it("is never less than its text, and grows with it", () => {
    const { height, contentHeight } = layoutCard({ ...data, height: 10 });
    expect(height).toBe(contentHeight);
    expect(layoutCard({ ...data, height: 500 }).height).toBe(500);
  });
});
