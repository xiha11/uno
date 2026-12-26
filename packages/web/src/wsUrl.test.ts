import { describe, expect, it } from "vitest";
import { resolveServerUrl, resolveWebSocketUrl } from "./wsUrl";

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

describe("resolveServerUrl", () => {
  it("未配置时返回 unset，用页面同源地址", () => {
    expect(resolveServerUrl(undefined)).toEqual({ kind: "unset" });
  });

  it("空字符串配置等同于未配置", () => {
    expect(resolveServerUrl("")).toEqual({ kind: "unset" });
  });

  it("纯空白配置等同于未配置", () => {
    expect(resolveServerUrl("   ")).toEqual({ kind: "unset" });
  });

  it("http 开头的配置换成 ws 并加 /ws 路径", () => {
    expect(resolveServerUrl("http://192.168.1.5:8080")).toEqual({
      kind: "ok",
      url: "ws://192.168.1.5:8080/ws",
    });
  });

  it("https 开头的配置换成 wss 并加 /ws 路径", () => {
    expect(resolveServerUrl("https://uno.example.com")).toEqual({
      kind: "ok",
      url: "wss://uno.example.com/ws",
    });
  });

  it("http 配置末尾的斜杠不重复成 //ws", () => {
    expect(resolveServerUrl("http://192.168.1.5:8080/")).toEqual({
      kind: "ok",
      url: "ws://192.168.1.5:8080/ws",
    });
  });

  it("ws 开头的配置原样使用", () => {
    expect(resolveServerUrl("ws://192.168.1.5:8080")).toEqual({
      kind: "ok",
      url: "ws://192.168.1.5:8080",
    });
  });

  it("wss 开头的配置原样使用（含路径）", () => {
    expect(resolveServerUrl("wss://uno.example.com/games")).toEqual({
      kind: "ok",
      url: "wss://uno.example.com/games",
    });
  });

  it("去掉首尾空白后再解析", () => {
    expect(resolveServerUrl("  http://192.168.1.5:8080  ")).toEqual({
      kind: "ok",
      url: "ws://192.168.1.5:8080/ws",
    });
  });

  it("四种开头之外的值不合法，带上原值供告警", () => {
    expect(resolveServerUrl("ftp://uno.example.com")).toEqual({
      kind: "invalid",
      value: "ftp://uno.example.com",
    });
    expect(resolveServerUrl("uno.example.com:8080")).toEqual({
      kind: "invalid",
      value: "uno.example.com:8080",
    });
  });
});
