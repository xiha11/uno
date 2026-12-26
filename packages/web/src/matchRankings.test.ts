import { describe, expect, it } from "vitest";
import type { MatchRanking } from "@uno/client-core";
import { sortRankings } from "./matchRankings";

describe("结算名次排序", () => {
  it("按剩余手牌数从少到多排列", () => {
    const input: MatchRanking[] = [
      { playerId: "p3", handCount: 5 },
      { playerId: "p1", handCount: 2 },
      { playerId: "p2", handCount: 9 },
    ];
    expect(sortRankings(input)).toEqual([
      { playerId: "p1", handCount: 2 },
      { playerId: "p3", handCount: 5 },
      { playerId: "p2", handCount: 9 },
    ]);
  });

  it("剩余张数相同的按传入顺序保持稳定", () => {
    const input: MatchRanking[] = [
      { playerId: "p2", handCount: 3 },
      { playerId: "p1", handCount: 3 },
      { playerId: "p4", handCount: 1 },
      { playerId: "p3", handCount: 3 },
    ];
    expect(sortRankings(input)).toEqual([
      { playerId: "p4", handCount: 1 },
      { playerId: "p2", handCount: 3 },
      { playerId: "p1", handCount: 3 },
      { playerId: "p3", handCount: 3 },
    ]);
  });

  it("不修改入参数组与元素", () => {
    const input: MatchRanking[] = [
      { playerId: "p2", handCount: 5 },
      { playerId: "p1", handCount: 1 },
    ];
    const before = input.map((entry) => ({ ...entry }));
    sortRankings(input);
    expect(input).toEqual(before);
  });
});
