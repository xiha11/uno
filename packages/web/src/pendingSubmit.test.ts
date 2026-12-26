import { describe, expect, it } from "vitest";
import { settlesPendingSubmit } from "./pendingSubmit";

// 建房、加入发出后按钮禁用，直到有结果（新的房间快照或错误）或连接断开。
// 这里测「一次界面事件是否解除在途」的判定本身。

describe("提交在途的解除判定", () => {
  it("收到新的房间快照即解除", () => {
    expect(settlesPendingSubmit({ kind: "room_snapshot" })).toBe(true);
  });

  it("收到错误即解除（被拒后能立刻重试）", () => {
    expect(settlesPendingSubmit({ kind: "error" })).toBe(true);
  });

  it("连接断开（未连接、连接中、重连中）都解除", () => {
    expect(
      settlesPendingSubmit({
        kind: "connection_status",
        status: "disconnected",
      }),
    ).toBe(true);
    expect(
      settlesPendingSubmit({ kind: "connection_status", status: "connecting" }),
    ).toBe(true);
    expect(
      settlesPendingSubmit({
        kind: "connection_status",
        status: "reconnecting",
      }),
    ).toBe(true);
  });

  it("仍是已连接的状态变化不解除（在途等结果）", () => {
    expect(
      settlesPendingSubmit({ kind: "connection_status", status: "connected" }),
    ).toBe(false);
  });
});
