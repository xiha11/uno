import { describe, expect, it } from "vitest";
import {
  avatarTraits,
  distinctAvatarTraits,
  distinctFrom,
} from "./avatarTraits";

// 头像特征（ticket #28）：按玩家 id 确定性推导，同一个玩家每局一样、
// 不同玩家的特征组合不同（GLOSSARY「头像」）。
// 撞车则偏移（A4）：按 id 顺序逐个推导后，可见特征（hue、body、eyes、
// mouth、horns、spots）与前面某个玩家完全相同的，hue 加固定偏移错开。

/** 可见特征里与撞车判断无关的动效参数摘掉后的小怪兽长相 */
function visibleOf(traits: {
  hue: number;
  body: number;
  eyes: number;
  mouth: number;
  horns: number;
  spots: unknown;
}): string {
  return JSON.stringify([
    traits.hue,
    traits.body,
    traits.eyes,
    traits.mouth,
    traits.horns,
    traits.spots,
  ]);
}

describe("按玩家 id 推导头像特征", () => {
  it("同一个 id 两次调用结果完全相同", () => {
    expect(avatarTraits("player-7f3a")).toEqual(avatarTraits("player-7f3a"));
  });

  it("已知 id 的完整特征钉死字面量（算法被无意改动时这里变红）", () => {
    // 期望值取自现行实现：FNV-1a("player-7f3a") = 0x7ef02276，四段字节按
    // avatarTraits 的取法展开；改任何一步（哈希、取段、映射）都会红
    expect(avatarTraits("player-7f3a")).toEqual({
      hue: 106,
      body: 1,
      eyes: 2,
      mouth: 0,
      horns: 0,
      spots: [[48, 40, 2]],
      breatheDuration: 2.4,
      blinkDuration: 4.6,
      blinkDelay: 1.8,
    });
  });

  it("8 个不同 id 的特征两两不完全相同", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    const traits = ids.map((id) => avatarTraits(id));
    for (let i = 0; i < traits.length; i += 1) {
      for (let j = i + 1; j < traits.length; j += 1) {
        expect(traits[i]).not.toEqual(traits[j]);
      }
    }
  });
});

describe("撞车则偏移（distinctFrom / distinctAvatarTraits）", () => {
  it("已知撞车的两个 id：p8 与 p3018 的可见特征完全相同", () => {
    // 钉住这对样本：它们可见特征撞车但动效参数不同（完整 traits 不相等）
    const p8 = avatarTraits("p8");
    const p3018 = avatarTraits("p3018");
    expect(visibleOf(p8)).toBe(visibleOf(p3018));
    expect(p8).not.toEqual(p3018);
  });

  it("distinctFrom：可见特征与已取的完全相同时，hue 加固定偏移、其余特征不动", () => {
    const first = avatarTraits("p8");
    const shifted = distinctFrom(avatarTraits("p3018"), [first]);
    expect(shifted.hue).toBe((first.hue + 37) % 360);
    expect(shifted.body).toBe(first.body);
    expect(shifted.eyes).toBe(first.eyes);
    expect(shifted.mouth).toBe(first.mouth);
    expect(shifted.horns).toBe(first.horns);
    expect(shifted.spots).toEqual(first.spots);
    expect(visibleOf(shifted)).not.toBe(visibleOf(first));
  });

  it("distinctFrom：不撞车时原样返回", () => {
    const first = avatarTraits("p1");
    expect(distinctFrom(avatarTraits("p2"), [first])).toEqual(
      avatarTraits("p2"),
    );
  });

  it("distinctFrom：偏移后仍撞车就继续偏移，直到不同", () => {
    const first = avatarTraits("p8");
    // 预先把输入和偏移会经过的 hue（+37、+74）都占住，逼出三次偏移；
    // 撞车要求全部可见特征相同，所以占位的项都带着 first 的长相、只换 hue
    const taken = [0, 1, 2].map((step) => ({
      ...first,
      hue: (first.hue + 37 * step) % 360,
    }));
    const shifted = distinctFrom({ ...first }, taken);
    expect(shifted.hue).not.toBe(taken[0].hue);
    expect(shifted.hue).not.toBe(taken[1].hue);
    expect(shifted.hue).not.toBe(taken[2].hue);
    expect(shifted.hue).toBe((first.hue + 37 * 3) % 360);
  });

  it("distinctAvatarTraits：撞车的两个 id 排在一起，后一个的 hue 被错开", () => {
    const [p8, p3018] = distinctAvatarTraits(["p8", "p3018"]);
    expect(visibleOf(p3018)).not.toBe(visibleOf(p8));
    expect(p3018.hue).toBe((avatarTraits("p3018").hue + 37) % 360);
    // 前面没有撞车对象的玩家原样保留
    expect(p8).toEqual(avatarTraits("p8"));
  });

  it("distinctAvatarTraits：8 个 id 的可见特征两两不同，输出与输入同序", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    const traits = distinctAvatarTraits(ids);
    expect(traits).toHaveLength(ids.length);
    for (let i = 0; i < traits.length; i += 1) {
      for (let j = i + 1; j < traits.length; j += 1) {
        expect(visibleOf(traits[i])).not.toBe(visibleOf(traits[j]));
      }
    }
  });
});
