import { describe, expect, it } from "vitest";
import { soundById } from "./soundCatalog";
import { auditionSound } from "./soundAudition";

// 试听路由（issue #38）：点一下播一声 = 构造一条「原样」待播项交给播放器
// 正常的播放入口。期望值用独立已知字面量（清单编号与压低标记取自 #33 清单），
// 不按实现重算。
describe("auditionSound", () => {
  it("发牌声（清单 #1，压低）：延迟、音高、声像、音量全零，压低标记为真", () => {
    expect(auditionSound(soundById("cardDeal"))).toEqual({
      id: "cardDeal",
      delayMs: 0,
      variantIndex: 0,
      pitchSemitones: 0,
      pan: 0,
      volumeDb: 0,
      fromMe: true,
      duckMusic: true,
    });
  });

  it("出数字牌（清单 #2，不压低）：压低标记为假", () => {
    expect(auditionSound(soundById("cardPlayNumber")).duckMusic).toBe(false);
  });
});
