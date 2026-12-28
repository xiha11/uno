import { describe, expect, it } from "vitest";
import { avatarTraits } from "./avatarTraits";

// 头像特征（ticket #28）：按玩家 id 确定性推导，同一个玩家每局一样、
// 不同玩家的特征组合不同（GLOSSARY「头像」）。

describe("按玩家 id 推导头像特征", () => {
  it("同一个 id 两次调用结果完全相同", () => {
    expect(avatarTraits("player-7f3a")).toEqual(avatarTraits("player-7f3a"));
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
