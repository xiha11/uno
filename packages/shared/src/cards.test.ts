import { describe, expect, it } from "vitest";
import { createDeck, type Card } from "./cards.js";

function countBy(deck: ReadonlyArray<Card>, keyOf: (card: Card) => string) {
  const counts = new Map<string, number>();
  for (const card of deck) {
    const key = keyOf(card);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

describe("整副牌", () => {
  it("共 108 张，id 不重复", () => {
    const deck = createDeck();
    expect(deck).toHaveLength(108);
    expect(new Set(deck.map((card) => card.id)).size).toBe(108);
  });

  it("每种颜色 0 一张、1 到 9 各两张", () => {
    const deck = createDeck();
    for (const color of ["red", "yellow", "green", "blue"] as const) {
      const colored = deck.filter(
        (card) => "color" in card && card.color === color,
      );
      expect(colored).toHaveLength(25);
      const numbers = countBy(
        colored.filter((card) => card.kind === "number"),
        (card) => String(card.kind === "number" ? card.value : ""),
      );
      expect(numbers.get("0")).toBe(1);
      for (let value = 1; value <= 9; value += 1) {
        expect(numbers.get(String(value))).toBe(2);
      }
    }
  });

  it("每种颜色跳过、反转、+2 各两张", () => {
    const deck = createDeck();
    for (const color of ["red", "yellow", "green", "blue"] as const) {
      const colored = deck.filter(
        (card) => "color" in card && card.color === color,
      );
      for (const kind of ["skip", "reverse", "draw_two"] as const) {
        expect(colored.filter((card) => card.kind === kind)).toHaveLength(2);
      }
    }
  });

  it("万能牌 4 张、+4 4 张", () => {
    const deck = createDeck();
    expect(deck.filter((card) => card.kind === "wild")).toHaveLength(4);
    expect(deck.filter((card) => card.kind === "wild_draw_four")).toHaveLength(
      4,
    );
  });
});
