import { describe, expect, it } from "vitest";
import { linkHint } from "./linkHint";

// 连接状态提示的文案（大厅和对局页在非「已连接」时显示的那一行）。
describe("连接状态提示", () => {
  it("已连接时不显示提示", () => {
    expect(linkHint("connected")).toBeUndefined();
  });

  it("断线重试中和还没连上时提示正在重连", () => {
    expect(linkHint("reconnecting")).toBe("连接已断开，正在重连…");
    expect(linkHint("offline")).toBe("连接已断开，正在重连…");
  });

  it("连接已恢复、在等快照时提示正在回到座位", () => {
    expect(linkHint("recovering")).toBe("正在回到座位…");
  });
});
