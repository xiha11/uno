import { describe, expect, it } from "vitest";
import { appRouteDecision, type HomeNoticeFlags } from "./appRoute";

// 首页提示标记样本：被移出、房间过期、房间丢失默认全假。
function flags(overrides?: Partial<HomeNoticeFlags>): HomeNoticeFlags {
  return {
    kicked: false,
    roomExpired: false,
    roomLost: false,
    ...overrides,
  };
}

describe("路由与首页提示标记的联动", () => {
  it("被挤下线时人在房间页：回首页显示提示，标记保留", () => {
    const decision = appRouteDecision({
      page: "room",
      previousPage: "room",
      hasRoom: false,
      flags: flags({ kicked: true }),
    });
    expect(decision.navigateTo).toBe("home");
    expect(decision.clearFlags).toBe(false);
  });

  it("被挤下线回到首页后再点加入：放行进加入页并清掉标记，不被拉回首页", () => {
    // 落到首页后的那次运行：人在首页、标记还在，提示继续显示
    const atHome = appRouteDecision({
      page: "home",
      previousPage: "room",
      hasRoom: false,
      flags: flags({ kicked: true }),
    });
    expect(atHome.navigateTo).toBeUndefined();
    expect(atHome.clearFlags).toBe(false);
    // 点「加入」离开首页：清掉标记放行（不区分加入、建房还是单机）
    const leaving = appRouteDecision({
      page: "join",
      previousPage: "home",
      hasRoom: false,
      flags: flags({ kicked: true }),
    });
    expect(leaving.navigateTo).toBeUndefined();
    expect(leaving.clearFlags).toBe(true);
    // 落到加入页后的那次运行：标记已清，不再有动作
    const settled = appRouteDecision({
      page: "join",
      previousPage: "join",
      hasRoom: false,
      flags: flags(),
    });
    expect(settled.navigateTo).toBeUndefined();
    expect(settled.clearFlags).toBe(false);
  });

  it("在加入页时标记置真（房间丢失）：回首页显示提示，标记保留", () => {
    const decision = appRouteDecision({
      page: "join",
      previousPage: "join",
      hasRoom: false,
      flags: flags({ roomLost: true }),
    });
    expect(decision.navigateTo).toBe("home");
    expect(decision.clearFlags).toBe(false);
  });

  it("标记为真时人在首页：不动，提示继续显示", () => {
    const decision = appRouteDecision({
      page: "home",
      previousPage: "home",
      hasRoom: false,
      flags: flags({ roomExpired: true, roomLost: true }),
    });
    expect(decision.navigateTo).toBeUndefined();
    expect(decision.clearFlags).toBe(false);
  });

  it("单机/建房成功：快照到达先导航房间页，落地后清掉残留标记", () => {
    const first = appRouteDecision({
      page: "home",
      previousPage: "home",
      hasRoom: true,
      flags: flags({ roomLost: true }),
    });
    expect(first.navigateTo).toBe("room");
    const second = appRouteDecision({
      page: "room",
      previousPage: "home",
      hasRoom: true,
      flags: flags({ roomLost: true }),
    });
    expect(second.navigateTo).toBeUndefined();
    expect(second.clearFlags).toBe(true);
  });

  it("有房间快照、人在加入页：拉回房间页", () => {
    const decision = appRouteDecision({
      page: "join",
      previousPage: "join",
      hasRoom: true,
      flags: flags(),
    });
    expect(decision.navigateTo).toBe("room");
    expect(decision.clearFlags).toBe(false);
  });

  it("没有标记、没有快照、页面不变：什么都不做", () => {
    const decision = appRouteDecision({
      page: "home",
      previousPage: "home",
      hasRoom: false,
      flags: flags(),
    });
    expect(decision.navigateTo).toBeUndefined();
    expect(decision.clearFlags).toBe(false);
  });
});
