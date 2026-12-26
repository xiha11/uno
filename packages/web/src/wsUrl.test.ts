import { describe, expect, it } from "vitest";
import { resolveWebSocketUrl } from "./wsUrl";

describe("resolveWebSocketUrl", () => {
  it("http 页面推导为同源 ws 地址，带 /ws 路径", () => {
    expect(
      resolveWebSocketUrl({ protocol: "http:", host: "127.0.0.1:1357" }),
    ).toBe("ws://127.0.0.1:1357/ws");
  });

  it("https 页面推导为 wss 地址", () => {
    expect(
      resolveWebSocketUrl({ protocol: "https:", host: "uno.example.com" }),
    ).toBe("wss://uno.example.com/ws");
  });
});
