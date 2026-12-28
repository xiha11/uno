import { describe, expect, it } from "vitest";
import { turnTimer } from "./turnTimer";

// 剩余毫秒数 → 座位块上的回合计时文案；null（不计时）→ undefined（不显示）。

describe("回合剩余秒数的格式", () => {
  it("null（该房间不计时）返回 undefined，界面据此不显示回合计时", () => {
    expect(turnTimer(null)).toBeUndefined();
  });

  it("剩余毫秒换算成向上取整的秒数", () => {
    expect(turnTimer(23_000)?.seconds).toBe(23);
    expect(turnTimer(22_500)?.seconds).toBe(23);
    expect(turnTimer(1)?.seconds).toBe(1);
  });

  it("已到截止时间显示 0 秒", () => {
    const timer = turnTimer(0);
    expect(timer?.seconds).toBe(0);
    expect(timer?.label).toContain("0 秒");
  });

  it("剩 10 秒以内算醒目（含 10 秒整），文案换成带「仅剩」的说法", () => {
    expect(turnTimer(10_000)).toEqual({
      seconds: 10,
      urgent: true,
      label: "仅剩 10 秒",
    });
    expect(turnTimer(9_500)).toEqual({
      seconds: 10,
      urgent: true,
      label: "仅剩 10 秒",
    });
    expect(turnTimer(10_500)).toEqual({
      seconds: 11,
      urgent: false,
      label: "11 秒",
    });
  });

  it("充裕时的文案是「N 秒」", () => {
    expect(turnTimer(23_000)).toEqual({
      seconds: 23,
      urgent: false,
      label: "23 秒",
    });
  });
});
