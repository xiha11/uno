import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HouseRules,
  IllegalActionReason,
  MatchAction,
  MatchEvent,
  MatchView,
  RoomSnapshot,
  ServerMessage,
} from "@uno/shared";
import {
  createFakeClock,
  createFakeRandomSource,
  createTestServer,
  type FakeClock,
  type FakeClient,
  type TestServer,
} from "./testing.js";
import { ROOM_IDLE_EXPIRE_MS } from "./rooms.js";

// 被替身委托的「真实策略」必须绕过 mock 取原实现：测试文件里直接 import
// "./ai.js" 拿到的已经是替身，委托它会无限递归。
const realChooseAiAction = (
  await vi.importActual<typeof import("./ai.js")>("./ai.js")
).chooseAiAction;

// 自动行动与定时器的健壮性（加固）：
// - 回退：策略动作被规则引擎拒绝后按阶段选最保守的动作。正常对局到不了这条
//   路径（策略只从合法动作里挑），用 chooseAiAction 的受控替身把「策略给出
//   非法动作 / 返回 null / 抛异常」注进来；替身默认透传真实策略。
// - 异常防护与重试：自动行动、回合期限、空闲过期三种定时器的回调抛异常不许
//   带崩服务器进程；自动行动失败排一次 1 秒后的重试，重试仍失败走回退。
// - 回合期限与空闲过期的回调异常用受控的规则引擎/编码器抛异常来模拟。

const aiControl = vi.hoisted(() => ({
  /** 覆盖策略；undefined 时透传真实策略 */
  override: undefined as
    | ((
        view: Parameters<typeof realChooseAiAction>[0],
        random: Parameters<typeof realChooseAiAction>[1],
      ) => ReturnType<typeof realChooseAiAction>)
    | undefined,
}));

const sharedControl = vi.hoisted(() => ({
  /** 置 true 时 submitAction 遇 draw 抛异常（模拟规则引擎故障） */
  bombSubmitDraw: false,
  /** 置 true 时 encodeServerMessage 遇 error 消息抛异常（模拟编码器故障） */
  bombEncodeError: false,
}));

vi.mock("@uno/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@uno/shared")>();
  const submitAction: typeof actual.submitAction = (
    match,
    playerId,
    action,
  ) => {
    if (sharedControl.bombSubmitDraw && action.type === "draw") {
      throw new Error(`规则引擎炸了：${playerId} 摸牌`);
    }
    return actual.submitAction(match, playerId, action);
  };
  const encodeServerMessage: typeof actual.encodeServerMessage = (message) => {
    if (sharedControl.bombEncodeError && message.type === "error") {
      throw new Error("编码器炸了：error 消息");
    }
    return actual.encodeServerMessage(message);
  };
  return { ...actual, submitAction, encodeServerMessage };
});

vi.mock("./ai.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ai.js")>();
  const chooseAiAction: typeof actual.chooseAiAction = (view, random) =>
    aiControl.override !== undefined
      ? aiControl.override(view, random)
      : actual.chooseAiAction(view, random);
  return { chooseAiAction };
});

const DAY = 24 * 60 * 60 * 1000;
/** 自动行动延迟：1.5 秒，见 rooms.ts 的 AUTO_ACTION_DELAY_MS */
const AUTO_ACTION_DELAY_MS = 1500;
/** 自动行动失败后的重试延迟，见加固任务的 1 秒重试 */
const AUTO_ACTION_RETRY_DELAY_MS = 1_000;

/** 策略替身返回的非法动作：牌 id 不存在，规则引擎一定拒绝 */
const ILLEGAL_PLAY: MatchAction = { type: "play", cardId: "no-such-card" };

let errorLogs: unknown[][] = [];

beforeEach(() => {
  errorLogs = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errorLogs.push(args);
  });
  sharedControl.bombSubmitDraw = false;
  sharedControl.bombEncodeError = false;
  aiControl.override = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function snapshotOf(messages: ServerMessage[]): RoomSnapshot {
  const found = [...messages]
    .reverse()
    .find((message) => message.type === "room_snapshot");
  if (found === undefined || found.type !== "room_snapshot") {
    throw new Error("没有收到房间快照");
  }
  return found.room;
}

function eventsOf(messages: ServerMessage[]): MatchEvent[] {
  return messages.flatMap((message) =>
    message.type === "room_snapshot" ? (message.events ?? []) : [],
  );
}

function sendActionMessage(client: FakeClient, action: MatchAction): void {
  switch (action.type) {
    case "play":
      client.send({ type: "play", cardId: action.cardId });
      return;
    case "play_drawn":
      client.send({ type: "play_drawn", cardId: action.cardId });
      return;
    case "choose_color":
      client.send({ type: "choose_color", color: action.color });
      return;
    case "choose_swap_target":
      client.send({
        type: "choose_swap_target",
        targetPlayerId: action.targetPlayerId,
      });
      return;
    case "catch_uno":
      client.send({ type: "catch_uno", targetPlayerId: action.targetPlayerId });
      return;
    case "stack":
      client.send({ type: "stack", cardId: action.cardId });
      return;
    default:
      client.send({ type: action.type });
      return;
  }
}

interface SoloRoom {
  server: TestServer;
  clock: FakeClock;
  host: FakeClient;
  roomCode: string;
  hostPlayerId: string;
  aiPlayerId: string;
  view: MatchView;
}

interface ThreeSeatRoom extends SoloRoom {
  guest: FakeClient;
  guestPlayerId: string;
}

/** 建一个「房主 + 小明 + AI」的房间并开局；可选注入房规、回合计时时长与拒绝回调 */
function createThreeSeatRoom(
  seed: number,
  options?: {
    houseRules?: HouseRules;
    turnTimerMs?: number;
    onAutoActionRejected?: (
      playerId: string,
      action: MatchAction,
      reason: IllegalActionReason,
    ) => void;
  },
): ThreeSeatRoom {
  const clock = createFakeClock();
  const server = createTestServer({
    clock,
    random: createFakeRandomSource(seed),
    heartbeatTimeoutMs: DAY,
    turnTimerMs: options?.turnTimerMs,
    onAutoActionRejected: options?.onAutoActionRejected,
  });
  const host = server.connect();
  host.send({ type: "create_room", nickname: "房主" });
  const roomCode = snapshotOf(host.receive()).roomCode;
  const guest = server.connect();
  guest.send({ type: "join_room", roomCode, nickname: "小明" });
  const guestPlayerId = snapshotOf(guest.receive()).you.playerId;
  host.receive();
  host.send({ type: "add_ai" });
  const aiPlayerId = snapshotOf(host.receive()).seats[2]?.playerId ?? "";
  guest.receive();
  if (options?.houseRules !== undefined) {
    host.send({ type: "set_house_rules", houseRules: options.houseRules });
    host.receive();
    guest.receive();
  }
  host.send({ type: "start_match" });
  const view = snapshotOf(host.receive()).match;
  if (view === undefined) {
    throw new Error("开局后没有对局视图");
  }
  return {
    server,
    clock,
    host,
    guest,
    roomCode,
    hostPlayerId: view.players[0]?.playerId ?? "",
    guestPlayerId,
    aiPlayerId,
    view,
  };
}

/** 建一个「房主 + 1 个 AI」的房间并开局 */
function createSoloRoom(seed: number): SoloRoom {
  const clock = createFakeClock();
  const server = createTestServer({
    clock,
    random: createFakeRandomSource(seed),
    heartbeatTimeoutMs: DAY,
  });
  const host = server.connect();
  host.send({ type: "create_room", nickname: "房主" });
  const roomCode = snapshotOf(host.receive()).roomCode;
  host.receive();
  host.send({ type: "add_ai" });
  const aiPlayerId = snapshotOf(host.receive()).seats[1]?.playerId ?? "";
  host.send({ type: "start_match" });
  const view = snapshotOf(host.receive()).match;
  if (view === undefined) {
    throw new Error("开局后没有对局视图");
  }
  return {
    server,
    clock,
    host,
    roomCode,
    hostPlayerId: view.players.find((seat) => !seat.isAi)?.playerId ?? "",
    aiPlayerId,
    view,
  };
}

interface DriveOptions {
  /** 房规；不传用全关 */
  houseRules?: HouseRules;
  /** 轮到在线房主时发什么动作 */
  hostAction: (view: MatchView) => MatchAction;
  /** 场景成立的谓词（对最新视图判断） */
  isScene: (view: MatchView) => boolean;
  /** 推进步数上限 */
  stepLimit?: number;
}

/**
 * 建房、开局、小明断线托管，然后驱动对局（房主按 hostAction 行动，托管座位
 * 和 AI 推进 1.5 秒行动），直到 isScene 成立。驱动期间策略走真实实现。
 */
function driveToScene(seed: number, options: DriveOptions): ThreeSeatRoom {
  const room = createThreeSeatRoom(seed, { houseRules: options.houseRules });
  room.guest.close();
  // 断线只广播一次；断线本身不改变对局状态，继续用开局存住的视图
  room.host.receive();
  let view = room.view;
  const stepLimit = options.stepLimit ?? 250;
  for (let step = 0; step < stepLimit; step += 1) {
    if (options.isScene(view)) {
      room.view = view;
      return room;
    }
    if (view.phase === "finished") {
      throw new Error("场景成立前对局就结束了");
    }
    if (view.currentPlayerId === room.hostPlayerId) {
      sendActionMessage(room.host, options.hostAction(view));
    } else {
      room.clock.advance(AUTO_ACTION_DELAY_MS);
    }
    const next = snapshotOf(room.host.receive()).match;
    if (next === undefined) {
      throw new Error("对局中快照没有对局视图");
    }
    view = next;
  }
  throw new Error(`场景在 ${stepLimit} 步内没有出现`);
}

/** 座位按加入顺序是房主、小明、AI：视图玩家列表的第二位就是小明 */
function guestIdOf(view: MatchView): string {
  return view.players[1]?.playerId ?? "";
}

describe("自动行动的按阶段回退", () => {
  /** 种子 2：房主 + 小明 + AI，AI 先手 */
  const AI_FIRST_SEED = 2;

  it("等待出牌阶段回退：策略动作被拒后代为摸一张（不是 legalActions[0]）", () => {
    const room = createThreeSeatRoom(AI_FIRST_SEED);
    // 种子前提：先手是 AI
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    aiControl.override = (view, random) =>
      view.phase === "awaiting_play"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    expect(messages.filter((message) => message.type === "error")).toEqual([]);
    expect(eventsOf(messages)).toEqual([
      { type: "drew", playerId: room.aiPlayerId, count: 1 },
    ]);
    const after = snapshotOf(messages).match;
    expect(after?.phase).toBe("awaiting_play_drawn");
    expect(after?.currentPlayerId).toBe(room.aiPlayerId);
    room.server.close();
  });

  it("等待出摸到的牌阶段回退：策略动作被拒后放弃出牌（无事件、轮转下一位）", () => {
    const room = createThreeSeatRoom(AI_FIRST_SEED);
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    // 两个阶段都注非法动作：第一跳回退摸牌把对局推进到等待出摸到的牌
    aiControl.override = (view, random) =>
      view.phase === "awaiting_play" || view.phase === "awaiting_play_drawn"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    room.host.receive();

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    expect(messages.filter((message) => message.type === "error")).toEqual([]);
    // keep_drawn 没有事件：摸到的牌留在手里，回合交出去（种子 2 的开局方向
    // 被首张反转过，下一位不写死是房主，只断言不再轮到 AI）
    expect(eventsOf(messages)).toEqual([]);
    const after = snapshotOf(messages).match;
    expect(after?.phase).toBe("awaiting_play");
    expect(after?.currentPlayerId).not.toBe(room.aiPlayerId);
    const aiHand = after?.players.find(
      (seat) => seat.playerId === room.aiPlayerId,
    )?.handCount;
    // 开局 7 张 + 回退摸到的 1 张
    expect(aiHand).toBe(8);
    room.server.close();
  });

  it("等待选择阶段回退：按规则引擎的 pickAutoColor 选手里最多的颜色", () => {
    // 种子 134（一次性扫描，脚本已删）：开局首张是万能牌，轮到 AI 选颜色，
    // AI 手牌是黄1、绿2、蓝4——最多颜色是蓝。旧的 legalActions[0] 回退会选
    // 红（选色动作恒按红黄绿蓝排列），正好区分开。
    const room = createSoloRoom(134);
    expect(room.view.phase).toBe("awaiting_choice");
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    aiControl.override = (view, random) =>
      view.phase === "awaiting_choice"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    expect(eventsOf(messages)).toEqual([
      { type: "color_chosen", playerId: room.aiPlayerId, color: "blue" },
    ]);
    room.server.close();
  });

  it("等待选择阶段回退（7/0 换牌）：按规则引擎的 pickAutoSwapTarget 选手牌最少的对象", () => {
    // 种子 1（一次性扫描，脚本已删）：小明断线托管，第 11 步轮到他选换牌对象
    const room = driveToScene(1, {
      houseRules: { stacking: true, sevenZero: true, jumpIn: false },
      hostAction: (view) => {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        return action;
      },
      isScene: (view) =>
        view.phase === "awaiting_choice" &&
        view.pendingChoice?.kind === "swap_target" &&
        view.currentPlayerId === guestIdOf(view),
    });
    const sceneView = room.view;
    expect(sceneView.currentPlayerId).toBe(room.guestPlayerId);
    // 期望对象按规则手算：手牌最少的其他玩家，并列取座位靠前
    const others = sceneView.players.filter(
      (seat) => seat.playerId !== room.guestPlayerId,
    );
    const minCount = Math.min(...others.map((seat) => seat.handCount));
    const expectedTarget = others.find(
      (seat) => seat.handCount === minCount,
    )?.playerId;
    aiControl.override = (view, random) =>
      view.phase === "awaiting_choice" &&
      view.pendingChoice?.kind === "swap_target"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    expect(eventsOf(messages)).toEqual([
      {
        type: "hands_swapped",
        playerId: room.guestPlayerId,
        targetPlayerId: expectedTarget,
      },
    ]);
    room.server.close();
  });

  it("等待摸牌回应阶段回退：接受摸牌；没传回调时默认回调打 console.error", () => {
    // 种子 3（一次性扫描，脚本已删）：小明断线托管，第 12 步他被 +4 指到
    const room = driveToScene(3, {
      hostAction: (view) => {
        const drawTwo = view.legalActions.find((action) => {
          if (action.type !== "play" && action.type !== "play_drawn") {
            return false;
          }
          return view.hand.some(
            (card) => card.id === action.cardId && card.kind === "draw_two",
          );
        });
        if (drawTwo !== undefined) {
          return drawTwo;
        }
        if (view.phase === "awaiting_play_drawn") {
          return { type: "keep_drawn" };
        }
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        return action;
      },
      isScene: (view) =>
        view.phase === "awaiting_draw_response" &&
        view.currentPlayerId === guestIdOf(view),
    });
    const expectedCount = room.view.pendingDraw?.count ?? -1;
    expect(expectedCount).toBeGreaterThan(0);
    aiControl.override = (view, random) =>
      view.phase === "awaiting_draw_response"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    expect(messages.filter((message) => message.type === "error")).toEqual([]);
    expect(eventsOf(messages)).toEqual([
      { type: "drew", playerId: room.guestPlayerId, count: expectedCount },
    ]);
    // 没传 onAutoActionRejected：默认回调把拒绝写进 console.error
    const rejectionLogs = errorLogs.filter((args) =>
      args.some(
        (arg) =>
          typeof arg === "string" &&
          arg.includes("自动行动被规则引擎拒绝") &&
          arg.includes(room.guestPlayerId),
      ),
    );
    expect(rejectionLogs).toHaveLength(1);
    expect(
      rejectionLogs[0]?.some(
        (arg) => typeof arg === "string" && arg.includes("wrong_phase"),
      ),
    ).toBe(true);
    room.server.close();
  });

  it("响应窗口阶段不回退：放弃这次自动行动，窗口照常到期关闭", () => {
    // 种子 0：AI 会在步数上限内打出倒数第二张，开出自己的响应窗口（有 UNO 要报）。
    // 替身必须在驱动前就位：报 UNO 的延迟是 0，替身不在就位时窗口会在
    // 打出同一批里被 AI 自己报掉。窗口里的替身返回非法出牌——调度层按
    // 跳牌延迟问一遍策略（顺带消耗一个随机数），到点提交被拒。
    aiControl.override = (view2, random) =>
      view2.phase === "response_window"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view2, random);
    const room = createSoloRoom(0);
    let view = room.view;
    for (let guard = 0; guard < 200 && view.phase !== "finished"; guard += 1) {
      const isAiPendingWindow =
        view.phase === "response_window" &&
        view.responseWindow?.playerId === room.aiPlayerId &&
        view.responseWindow?.unoPending === true;
      if (isAiPendingWindow) {
        break;
      }
      if (view.currentPlayerId === room.hostPlayerId) {
        const action = view.legalActions[0];
        if (action === undefined) {
          throw new Error("种子前提不成立：轮到房主但没有合法动作");
        }
        sendActionMessage(room.host, action);
      } else {
        room.clock.advance(AUTO_ACTION_DELAY_MS);
      }
      const messages = room.host.receive();
      // 驱动途中房主的窗口也会让 AI 的抓 UNO 走到替身：非法动作被拒后
      // 不回退，这一步没有广播、视图不变，窗口等自己的计时兜底
      if (messages.length === 0) {
        continue;
      }
      const next = snapshotOf(messages).match;
      if (next === undefined) {
        throw new Error("对局中快照没有对局视图");
      }
      view = next;
    }
    expect(view.phase).toBe("response_window");
    expect(view.responseWindow?.playerId).toBe(room.aiPlayerId);
    expect(view.responseWindow?.unoPending).toBe(true);

    // 推过跳牌延迟的上界：替身的非法动作被拒，响应窗口不回退——没有任何
    // 广播（AI 没报 UNO，也没 replace 成别的动作），只有默认回调记了日志
    room.clock.advance(1_600);
    expect(room.host.receive()).toEqual([]);
    expect(errorLogs.length).toBeGreaterThanOrEqual(1);

    // 窗口照常由窗口计时关闭，对局继续（没有 uno_called、没有错误消息）
    room.clock.advance(3_000);
    const afterExpiry = room.host.receive();
    expect(afterExpiry.filter((message) => message.type === "error")).toEqual(
      [],
    );
    expect(
      eventsOf(afterExpiry).filter((event) => event.type === "uno_called"),
    ).toEqual([]);
    const closed = snapshotOf(afterExpiry).match;
    expect(closed?.responseWindow).toBeUndefined();
    expect(closed?.phase).not.toBe("response_window");
    room.server.close();
  });

  it("回调抛异常不影响回退：回退已提交，异常单独捕获并记录", () => {
    const room = createThreeSeatRoom(AI_FIRST_SEED, {
      onAutoActionRejected: () => {
        throw new Error("回调炸了");
      },
    });
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    aiControl.override = (view, random) =>
      view.phase === "awaiting_play"
        ? ILLEGAL_PLAY
        : realChooseAiAction(view, random);

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    const messages = room.host.receive();
    // 回退先于回调发生：摸牌已经落地
    expect(eventsOf(messages)).toEqual([
      { type: "drew", playerId: room.aiPlayerId, count: 1 },
    ]);
    // 回调抛出的异常被单独捕获并记录，进程没有崩
    expect(
      errorLogs.some((args) =>
        args.some(
          (arg) => arg instanceof Error && arg.message.includes("回调炸了"),
        ),
      ),
    ).toBe(true);
    room.server.close();
  });
});

describe("定时器回调的异常防护与重试", () => {
  /** 种子 2：房主 + 小明 + AI，AI 先手 */
  const AI_FIRST_SEED = 2;
  /** 种子 1：房主先手且有牌可出 */
  const HOST_FIRST_SEED = 1;

  it("自动行动回调抛异常：进程不崩、记日志（房间码+用途）、1 秒后重试成功", () => {
    const room = createThreeSeatRoom(AI_FIRST_SEED);
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    let calls = 0;
    aiControl.override = (view, random) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("策略炸了");
      }
      return realChooseAiAction(view, random);
    };

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    // 第一次失败被防护住：没有事件，进程没崩，日志带房间码和用途
    expect(room.host.receive()).toEqual([]);
    expect(errorLogs).toHaveLength(1);
    expect(typeof errorLogs[0]?.[0]).toBe("string");
    expect(String(errorLogs[0]?.[0])).toContain(room.roomCode);
    expect(String(errorLogs[0]?.[0])).toContain("自动行动");

    room.clock.advance(AUTO_ACTION_RETRY_DELAY_MS);
    // 重试走真实策略：对局继续推进，不再有新的失败日志
    const retryMessages = room.host.receive();
    expect(retryMessages.filter((message) => message.type === "error")).toEqual(
      [],
    );
    expect(eventsOf(retryMessages).length).toBeGreaterThanOrEqual(1);
    expect(errorLogs).toHaveLength(1);
    room.server.close();
  });

  it("策略在该行动时返回 null：先重试一次，重试仍失败就按阶段回退（摸牌）", () => {
    const room = createThreeSeatRoom(AI_FIRST_SEED);
    expect(room.view.currentPlayerId).toBe(room.aiPlayerId);
    let calls = 0;
    aiControl.override = (view, random) => {
      calls += 1;
      if (calls <= 2) {
        return null;
      }
      return realChooseAiAction(view, random);
    };

    room.clock.advance(AUTO_ACTION_DELAY_MS);
    // 第一次返回 null：没有动作，也没有崩溃
    expect(room.host.receive()).toEqual([]);
    expect(errorLogs).toHaveLength(1);

    room.clock.advance(AUTO_ACTION_RETRY_DELAY_MS);
    // 重试仍返回 null：按阶段回退摸一张，对局不卡死
    const retryMessages = room.host.receive();
    expect(eventsOf(retryMessages)).toEqual([
      { type: "drew", playerId: room.aiPlayerId, count: 1 },
    ]);
    room.server.close();
  });

  it("一个房间的定时器异常不影响另一个房间：只有异常房间留下失败日志", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(AI_FIRST_SEED),
      heartbeatTimeoutMs: DAY,
    });
    // 房间 A：开局（AI 先手），策略替身第一次调用就抛异常
    const roomAHost = server.connect();
    roomAHost.send({ type: "create_room", nickname: "房主A" });
    const roomACode = snapshotOf(roomAHost.receive()).roomCode;
    const roomAGuest = server.connect();
    roomAGuest.send({
      type: "join_room",
      roomCode: roomACode,
      nickname: "小明A",
    });
    roomAGuest.receive();
    roomAHost.receive();
    roomAHost.send({ type: "add_ai" });
    const roomAAiId = snapshotOf(roomAHost.receive()).seats[2]?.playerId ?? "";
    roomAGuest.receive();
    roomAHost.send({ type: "start_match" });
    const roomAView = snapshotOf(roomAHost.receive()).match;
    expect(roomAView?.currentPlayerId).toBe(roomAAiId);
    // 房间 B：同样开局，从头到尾只走真实策略
    const roomBHost = server.connect();
    roomBHost.send({ type: "create_room", nickname: "房主B" });
    const roomBCode = snapshotOf(roomBHost.receive()).roomCode;
    const roomBGuest = server.connect();
    roomBGuest.send({
      type: "join_room",
      roomCode: roomBCode,
      nickname: "小明B",
    });
    roomBGuest.receive();
    roomBHost.receive();
    roomBHost.send({ type: "add_ai" });
    const roomBAiId = snapshotOf(roomBHost.receive()).seats[2]?.playerId ?? "";
    roomBGuest.receive();
    roomBHost.send({ type: "start_match" });
    const roomBView = snapshotOf(roomBHost.receive()).match;
    if (roomAView === undefined || roomBView === undefined) {
      throw new Error("开局后没有对局视图");
    }
    // 房间 B 的开局轮到谁不保证是 AI（种子接续决定）：把两个真人的回合都
    // 走掉，直到轮到 AI，让自动行动定时器排上，推进时 A、B 两边同时到点。
    // legalActions 在快照里是收件人自己的可做动作：动作要从行动者自己的
    // 最新快照里取。
    let bPrep = roomBView;
    const roomBHostPlayerId =
      roomBView.players.find((seat) => !seat.isAi)?.playerId ?? "";
    for (let prep = 0; prep < 12; prep += 1) {
      if (bPrep.phase === "finished") {
        throw new Error("房间 B 在准备阶段就结束了");
      }
      if (bPrep.currentPlayerId === roomBAiId) {
        break;
      }
      const isHostTurn = bPrep.currentPlayerId === roomBHostPlayerId;
      const actor = isHostTurn ? roomBHost : roomBGuest;
      const actorView = snapshotOf(actor.receive()).match;
      if (actorView === undefined) {
        throw new Error("房间 B 准备阶段行动者没有快照");
      }
      const action = actorView.legalActions[0];
      if (action === undefined) {
        throw new Error("房间 B 准备阶段真人没有合法动作");
      }
      sendActionMessage(actor, action);
      const next = snapshotOf(actor.receive()).match;
      if (next === undefined) {
        throw new Error("房间 B 准备阶段快照丢失");
      }
      bPrep = next;
    }
    expect(bPrep.currentPlayerId).toBe(roomBAiId);

    let calls = 0;
    aiControl.override = (view, random) => {
      calls += 1;
      if (calls === 1) {
        throw new Error("策略炸了");
      }
      return realChooseAiAction(view, random);
    };

    // 房间 A 的定时器登记更早，同一批推进里先触发：A 抛异常，B 正常行动
    clock.advance(AUTO_ACTION_DELAY_MS);
    const aMessages = roomAHost.receive();
    const bMessages = roomBHost.receive();
    expect(aMessages).toEqual([]);
    expect(errorLogs).toHaveLength(1);
    expect(String(errorLogs[0]?.[0])).toContain(roomACode);
    expect(
      eventsOf(bMessages).length,
      "房间 B 的 AI 应当正常行动",
    ).toBeGreaterThanOrEqual(1);
    expect(bMessages.filter((message) => message.type === "error")).toEqual([]);
    const bAfter = snapshotOf(bMessages).match;
    expect(bAfter?.currentPlayerId).not.toBe(roomBView.currentPlayerId);

    // 房间 A 的重试走真实策略：对局继续推进
    clock.advance(AUTO_ACTION_RETRY_DELAY_MS);
    const aRetryMessages = roomAHost.receive();
    expect(
      eventsOf(aRetryMessages).length,
      "房间 A 重试后应当继续推进",
    ).toBeGreaterThanOrEqual(1);
    expect(errorLogs).toHaveLength(1);
    server.close();
  });

  it("回合期限定时器回调抛异常：进程不崩、记日志（房间码+用途）、房主随后仍能出牌", () => {
    // 种子 1：房主先手且有牌可出；期限 1 秒
    const room = createThreeSeatRoom(HOST_FIRST_SEED, { turnTimerMs: 1000 });
    expect(room.view.currentPlayerId).toBe(room.hostPlayerId);
    expect(room.view.phase).toBe("awaiting_play");
    sharedControl.bombSubmitDraw = true;

    room.clock.advance(1000);
    // 期限代作（摸一张）在规则引擎里炸了：被防护住，状态不变
    expect(room.host.receive()).toEqual([]);
    expect(errorLogs).toHaveLength(1);
    expect(String(errorLogs[0]?.[0])).toContain(room.roomCode);
    expect(String(errorLogs[0]?.[0])).toContain("回合期限");

    // 修好规则引擎后房主照常出牌：对局继续推进
    sharedControl.bombSubmitDraw = false;
    const play = room.view.legalActions.find(
      (action) => action.type === "play",
    );
    if (play?.type !== "play") {
      throw new Error("种子前提不成立：房主没有可出的牌");
    }
    room.host.send({ type: "play", cardId: play.cardId });
    const messages = room.host.receive();
    expect(messages.filter((message) => message.type === "error")).toEqual([]);
    const playedCard = room.view.hand.find((card) => card.id === play.cardId);
    expect(eventsOf(messages)).toEqual([
      { type: "played", playerId: room.hostPlayerId, card: playedCard },
    ]);
    room.server.close();
  });

  it("空闲过期定时器回调抛异常：进程不崩、记日志（房间码+用途）、服务器仍能建新房间", () => {
    const clock = createFakeClock();
    const server = createTestServer({
      clock,
      random: createFakeRandomSource(7),
      heartbeatTimeoutMs: DAY,
    });
    const host = server.connect();
    host.send({ type: "create_room", nickname: "房主" });
    const roomCode = snapshotOf(host.receive()).roomCode;
    sharedControl.bombEncodeError = true;

    clock.advance(ROOM_IDLE_EXPIRE_MS);
    // 过期通知在编码器里炸了：被防护住，进程没崩
    expect(host.receive()).toEqual([]);
    expect(errorLogs).toHaveLength(1);
    expect(String(errorLogs[0]?.[0])).toContain(roomCode);
    expect(String(errorLogs[0]?.[0])).toContain("空闲过期");

    // 服务器仍然可用：新连接能正常建房
    sharedControl.bombEncodeError = false;
    const newcomer = server.connect();
    newcomer.send({ type: "create_room", nickname: "新人" });
    const newRoom = snapshotOf(newcomer.receive());
    expect(newRoom.roomCode).not.toBe(roomCode);
    expect(newRoom.seats).toHaveLength(1);
    server.close();
  });
});
