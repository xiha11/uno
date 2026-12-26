import { describe, expect, it } from "vitest";
import { buildJoinLink } from "./joinLink";

// 加入链接 = origin + path + #/join/<房间码>（任务书已定），发给朋友在另一台设备打开。

describe("加入链接的生成", () => {
  it("拼在页面地址的片段部分", () => {
    expect(
      buildJoinLink(
        { origin: "http://192.168.1.5:1357", pathname: "/" },
        "AB2D",
      ),
    ).toBe("http://192.168.1.5:1357/#/join/AB2D");
  });

  it("页面不在根路径时拼在路径后面", () => {
    expect(
      buildJoinLink(
        { origin: "https://uno.example.com", pathname: "/game/index.html" },
        "AB2D",
      ),
    ).toBe("https://uno.example.com/game/index.html#/join/AB2D");
  });
});
