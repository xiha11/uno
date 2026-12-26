import { describe, expect, it } from "vitest";
import { turnCountdown } from "./turnCountdown";

// 剩余毫秒数 → 座位牌上的倒计时文案；null（不计时）→ undefined（不显示）。

describe("回合剩余秒数的格式", () => {
  it("null（该房间不计时）返回 undefined，界面据此不显示倒计时", () => {
    expect(turnCountdown(null)).toBeUndefined();
  });

  it("剩余毫秒换算成向上取整的秒数", () => {
    expect(turnCountdown(23_000)?.seconds).toBe(23);
    expect(turnCountdown(22_500)?.seconds).toBe(23);
    expect(turnCountdown(1)?.seconds).toBe(1);
  });

  it("已到截止时间显示 0 秒", () => {
    const countdown = turnCountdown(0);
    expect(countdown?.seconds).toBe(0);
    expect(countdown?.label).toContain("0 秒");
  });

  it("剩 10 秒以内算醒目（含 10 秒整），文案换成带「仅剩」的说法", () => {
    expect(turnCountdown(10_000)).toEqual({
      seconds: 10,
      urgent: true,
      label: "仅剩 10 秒",
    });
    expect(turnCountdown(9_500)).toEqual({
      seconds: 10,
      urgent: true,
      label: "仅剩 10 秒",
    });
    expect(turnCountdown(10_500)).toEqual({
      seconds: 11,
      urgent: false,
      label: "11 秒",
    });
  });

  it("充裕时的文案是「N 秒」", () => {
    expect(turnCountdown(23_000)).toEqual({
      seconds: 23,
      urgent: false,
      label: "23 秒",
    });
  });
});
