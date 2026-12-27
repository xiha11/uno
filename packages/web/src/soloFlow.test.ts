import { describe, expect, it } from "vitest";
import { advanceSoloFlow, type SoloStep } from "./soloFlow";

// 「单机」（规格第 19 行）：1 名真人加 1 到 7 个 AI，立刻开局。
// 点「单机」后连续完成建房、加 1 个 AI、开始对局；每一步都等上一步的结果
// （房间快照）再发下一条，不假设服务器按顺序处理同时发出的消息。

describe("单机流程", () => {
  it("点「单机」先发出建房", () => {
    expect(advanceSoloFlow("idle", { kind: "start" })).toEqual({
      step: "creating",
      action: "create_room",
    });
  });

  it("建房成功（第一份快照）后发出加 AI", () => {
    expect(advanceSoloFlow("creating", { kind: "room_snapshot" })).toEqual({
      step: "adding_ai",
      action: "add_ai",
    });
  });

  it("AI 加上（第二份快照）后发出开始对局", () => {
    expect(advanceSoloFlow("adding_ai", { kind: "room_snapshot" })).toEqual({
      step: "starting",
      action: "start_match",
    });
  });

  it("对局开始（第三份快照）后流程结束，不再发消息", () => {
    expect(advanceSoloFlow("starting", { kind: "room_snapshot" })).toEqual({
      step: "idle",
      action: undefined,
    });
  });

  it("整条流程发出的消息依次是建房、加 AI、开始对局", () => {
    const actions: string[] = [];
    let step: SoloStep = "idle";
    const drive = (event: Parameters<typeof advanceSoloFlow>[1]) => {
      const transition = advanceSoloFlow(step, event);
      step = transition.step;
      if (transition.action !== undefined) {
        actions.push(transition.action);
      }
    };
    drive({ kind: "start" });
    drive({ kind: "room_snapshot" });
    drive({ kind: "room_snapshot" });
    drive({ kind: "room_snapshot" });
    expect(actions).toEqual(["create_room", "add_ai", "start_match"]);
  });

  it("建房失败（错误）时停下：回初始步、不再发消息", () => {
    expect(advanceSoloFlow("creating", { kind: "error" })).toEqual({
      step: "idle",
      action: undefined,
    });
  });

  it("加 AI 失败（错误）时停下：不再继续开始对局", () => {
    expect(advanceSoloFlow("adding_ai", { kind: "error" })).toEqual({
      step: "idle",
      action: undefined,
    });
  });

  it("流程中断线（连接不再是已连接）时停下", () => {
    expect(
      advanceSoloFlow("adding_ai", {
        kind: "connection_status",
        status: "reconnecting",
      }),
    ).toEqual({ step: "idle", action: undefined });
  });

  it("已连接的状态变化不打断流程", () => {
    expect(
      advanceSoloFlow("adding_ai", {
        kind: "connection_status",
        status: "connected",
      }),
    ).toEqual({ step: "adding_ai", action: undefined });
  });
});
