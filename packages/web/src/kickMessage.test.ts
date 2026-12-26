import { describe, expect, it } from "vitest";
import { kickMessage } from "./kickMessage";

// 被要求离开房间的提示文案（kicked 的 reason 决定显示哪句）。
describe("被要求离开房间的提示", () => {
  it("座位被别的页面接管时提示座位已有人连入", () => {
    expect(kickMessage("replaced")).toBe("这个座位已在别的页面连入");
  });

  it("被房主移出时保持原有文案", () => {
    expect(kickMessage("removed")).toBe("你已被房主移出房间");
  });
});
