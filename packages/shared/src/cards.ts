// 牌：颜色、牌面和整副 108 张的构成。整副牌的顺序固定，洗牌在创建对局时进行。

/** 牌的颜色；万能牌和 +4 没有颜色 */
export type Color = "red" | "yellow" | "green" | "blue";

/** 颜色的固定排列，整副牌的构造和手牌排序都按这个顺序 */
export const COLORS: readonly Color[] = ["red", "yellow", "green", "blue"];

/** 一张牌；id 在整副牌内唯一，格式见 createDeck */
export type Card = { id: string } & (
  | { kind: "number"; color: Color; value: number }
  | { kind: "skip" | "reverse" | "draw_two"; color: Color }
  | { kind: "wild" }
  | { kind: "wild_draw_four" }
);

/** 数字牌的牌面取值 0 到 9 */
const NUMBER_VALUES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/**
 * 构造整副 108 张的牌，顺序固定：每种颜色先 0 一张、1 到 9 各两张，
 * 再跳过、反转、+2 各两张；最后万能牌 4 张、+4 4 张。
 * id 格式是「颜色-牌面-序号」，牌面为数字值或功能名，同色同面从 1 起编号；
 * 万能牌和 +4 没有颜色，是「牌面-序号」，例如 red-5-1、red-skip-2、wild-3。
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  const ordinals = new Map<string, number>();
  const add = (base: string, card: Card): void => {
    const ordinal = (ordinals.get(base) ?? 0) + 1;
    ordinals.set(base, ordinal);
    deck.push({ ...card, id: `${base}-${ordinal}` });
  };
  for (const color of COLORS) {
    for (const value of NUMBER_VALUES) {
      add(`${color}-${value}`, { id: "", kind: "number", color, value });
      if (value > 0) {
        add(`${color}-${value}`, { id: "", kind: "number", color, value });
      }
    }
    for (const kind of ["skip", "reverse", "draw_two"] as const) {
      add(`${color}-${kind}`, { id: "", kind, color });
      add(`${color}-${kind}`, { id: "", kind, color });
    }
  }
  for (let ordinal = 1; ordinal <= 4; ordinal += 1) {
    deck.push({ id: `wild-${ordinal}`, kind: "wild" });
    deck.push({ id: `wild_draw_four-${ordinal}`, kind: "wild_draw_four" });
  }
  return deck;
}
