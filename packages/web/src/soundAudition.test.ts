import { describe, expect, it } from "vitest";
import { soundById, type SoundEntry } from "./soundCatalog";
import { auditionSound } from "./soundAudition";

// 试听路由（issue #38）：点一下播一声 = 构造一条「原样」待播项交给播放器
// 正常的播放入口。待播项按「我」的视角基准构造（pendingSound，与对局一致：
// 音量基准「我」+1.5dB、压低标记取自音效表）。期望值用独立已知字面量
// （清单编号、+1.5dB 与压低标记取自 #33 清单与丰富度一节），不按实现重算。
describe("auditionSound", () => {
  it("发牌声（清单 #1，压低）：延迟、音高、声像全零，音量按「我」的视角基准，压低标记为真", () => {
    expect(auditionSound(soundById("cardDeal"))).toEqual({
      id: "cardDeal",
      delayMs: 0,
      variantIndex: 0,
      pitchSemitones: 0,
      pan: 0,
      volumeDb: 1.5,
      fromMe: true,
      duckMusic: true,
    });
  });

  it("出数字牌（清单 #2，不压低）：压低标记为假", () => {
    expect(auditionSound(soundById("cardPlayNumber")).duckMusic).toBe(false);
  });

  it("变体取第一个、其余偏移全零（试听条件由试听页按需覆盖）", () => {
    const sound = auditionSound(soundById("cardPlayNumber"));
    expect(sound.variantIndex).toBe(0);
    expect(sound.pitchSemitones).toBe(0);
    expect(sound.delayMs).toBe(0);
    expect(sound.pan).toBe(0);
  });
});

/** 造一个合成条目（可带 / 不带默认扫声像，不钉音效表数据） */
function syntheticEntry(panSweep?: { from: number; to: number }): SoundEntry {
  return {
    id: "cardPlayNumber",
    number: 2,
    moment: "",
    trigger: "",
    variants: [{ layers: [{ file: "/sounds/card-place-1.mp3", offsetMs: 0 }] }],
    durationMs: 630,
    duckMusic: false,
    panSweep,
  };
}

describe("auditionSound 带上条目的默认扫声像（0 轮换的「呼」在试听页听得到扫动）", () => {
  it("条目带 panSweep：原样带进待播项", () => {
    const sound = auditionSound(syntheticEntry({ from: -0.6, to: 0.6 }));
    expect(sound.panSweep).toEqual({ from: -0.6, to: 0.6 });
  });

  it("条目不带 panSweep：待播项不扫", () => {
    expect(auditionSound(syntheticEntry(undefined)).panSweep).toBeUndefined();
  });
});
