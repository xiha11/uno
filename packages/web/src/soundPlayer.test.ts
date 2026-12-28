import { describe, expect, it } from "vitest";
import type { PendingSound } from "./pendingSound";
import { batchShiftMs, shiftBatch } from "./soundPlayer";

// 播放器的两条跨调度状态是纯函数的部分（#40）：两批最小间隔的判定与整批
// 平移。期望值全部用规格的字面量（120 毫秒），不引用实现常量推导。在播
// 排程、停音这些副作用没有 node 环境的自动化测试。

describe("两批最小间隔的纯函数 batchShiftMs", () => {
  it("上一批起响后满 120 毫秒：不再推（返回 0）", () => {
    expect(batchShiftMs(1000, 1120)).toBe(0);
    expect(batchShiftMs(1000, 5000)).toBe(0);
  });

  it("不足 120 毫秒：推到正好满 120", () => {
    expect(batchShiftMs(1000, 1000)).toBe(120);
    expect(batchShiftMs(1000, 1090)).toBe(30);
  });
});

describe("整批平移 shiftBatch：批内每条加同一平移量并按有效起播时刻排序", () => {
  const base = (
    delayMs: number,
    id: PendingSound["id"] = "cardDraw",
  ): PendingSound => ({
    id,
    delayMs,
    variantIndex: 0,
    pitchSemitones: 0,
    pan: 0,
    volumeDb: 0,
    fromMe: true,
    duckMusic: false,
  });

  it("每条都加同一个平移量（不只第一条）：批内相对延迟不变", () => {
    const shifted = shiftBatch([base(400, "cardPlayNumber"), base(550)], 90);
    expect(shifted.map((sound) => sound.delayMs)).toEqual([490, 640]);
  });

  it("平移后按有效起播时刻升序排（提醒音排后、罚摸连响保持相对顺序）", () => {
    const shifted = shiftBatch(
      [
        base(1200, "promptMyTurn"),
        base(400, "cardPlayNumber"),
        base(550),
        base(630),
      ],
      0,
    );
    expect(shifted.map((sound) => sound.delayMs)).toEqual([
      400, 550, 630, 1200,
    ]);
    expect(shifted.map((sound) => sound.id)).toEqual([
      "cardPlayNumber",
      "cardDraw",
      "cardDraw",
      "promptMyTurn",
    ]);
  });

  it("平移量 0 也排序；入参不修改（返回新数组）", () => {
    const original = [base(630), base(400, "cardPlayNumber")];
    const snapshot = original.map((sound) => ({ ...sound }));
    const shifted = shiftBatch(original, 0);
    expect(shifted.map((sound) => sound.delayMs)).toEqual([400, 630]);
    expect(original).toEqual(snapshot);
  });
});
