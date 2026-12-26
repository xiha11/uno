import { describe, expect, it } from "vitest";
import { parseHash, routeToHash } from "./router";

// 路由格式（任务书已定）：首页 #/（没有 hash 也进首页）、加入页 #/join/<房间码>、房间页 #/room。

describe("hash 解析成路由", () => {
  it("空 hash 和 #/ 都是首页", () => {
    expect(parseHash("")).toEqual({ page: "home" });
    expect(parseHash("#")).toEqual({ page: "home" });
    expect(parseHash("#/")).toEqual({ page: "home" });
  });

  it("#/room 是房间页", () => {
    expect(parseHash("#/room")).toEqual({ page: "room" });
  });

  it("#/join/<房间码> 是加入页，房间码原样保留", () => {
    expect(parseHash("#/join/AB2D")).toEqual({
      page: "join",
      roomCode: "AB2D",
    });
    expect(parseHash("#/join/ab2d")).toEqual({
      page: "join",
      roomCode: "ab2d",
    });
    expect(parseHash("#/join/")).toEqual({ page: "join", roomCode: "" });
  });

  it("未知路径回首页", () => {
    expect(parseHash("#/whatever")).toEqual({ page: "home" });
    expect(parseHash("#/join")).toEqual({ page: "home" });
    expect(parseHash("#join/AB2D")).toEqual({ page: "home" });
  });
});

describe("路由转回 hash", () => {
  it("三种路由都能转成对应 hash，与解析互为逆运算", () => {
    expect(routeToHash({ page: "home" })).toBe("#/");
    expect(routeToHash({ page: "room" })).toBe("#/room");
    expect(routeToHash({ page: "join", roomCode: "AB2D" })).toBe("#/join/AB2D");

    const routes = [
      { page: "home" } as const,
      { page: "room" } as const,
      { page: "join", roomCode: "AB2D" } as const,
    ];
    for (const route of routes) {
      expect(parseHash(routeToHash(route))).toEqual(route);
    }
  });
});
