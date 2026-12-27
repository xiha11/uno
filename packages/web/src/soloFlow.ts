import type { ConnectionStatus } from "@uno/client-core";

// 「单机」流程的纯状态机（规格第 19 行：1 名真人加 1 到 7 个 AI，立刻开局）。
// 点「单机」后连续完成建房、加 1 个 AI、开始对局，玩家直接进对局；
// 想自己调整 AI 数量的玩家仍走「建房」，不进本流程。
// 每一步都等上一步的结果（房间快照）再发下一条——不假设服务器按顺序
// 处理同时发出的消息。中途被拒或断线就停下，提示走现有错误通道。

/** 「单机」流程进行到哪一步；idle 是不在流程中 */
export type SoloStep = "idle" | "creating" | "adding_ai" | "starting";

/** 驱动「单机」流程的事件 */
export type SoloEvent =
  | { kind: "start" }
  /** 房间快照到达：上一步的结果（建房成功、AI 加上、对局开始） */
  | { kind: "room_snapshot" }
  /** 服务器拒绝了上一步 */
  | { kind: "error" }
  | { kind: "connection_status"; status: ConnectionStatus };

/** 下一条要发的消息；undefined 表示不发 */
export type SoloAction = "create_room" | "add_ai" | "start_match";

export interface SoloTransition {
  /** 流程的下一步 */
  step: SoloStep;
  /** 这一步要发的消息 */
  action: SoloAction | undefined;
}

/**
 * 「单机」流程推进一步：建房 →（快照）→ 加 AI →（快照）→ 开始对局 →（快照）→ 结束。
 * 任何一步出错或连接断开都回到 idle 并停发消息；快照驱动只在流程中生效。
 */
export function advanceSoloFlow(
  step: SoloStep,
  event: SoloEvent,
): SoloTransition {
  if (event.kind === "start") {
    return { step: "creating", action: "create_room" };
  }
  if (event.kind === "error") {
    return { step: "idle", action: undefined };
  }
  if (event.kind === "connection_status") {
    if (event.status !== "connected") {
      return { step: "idle", action: undefined };
    }
    return { step, action: undefined };
  }
  switch (step) {
    case "creating":
      return { step: "adding_ai", action: "add_ai" };
    case "adding_ai":
      return { step: "starting", action: "start_match" };
    default:
      // starting：第三份快照（对局开始的快照）到达，流程结束；
      // idle：不在流程中，快照与流程无关
      return { step: "idle", action: undefined };
  }
}
