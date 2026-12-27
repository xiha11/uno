import {
  shouldReconnect,
  type RoomLinkState,
  type RoomSnapshot,
} from "@uno/client-core";

// 房间页渲染哪一态的纯函数：大厅、对局中、结算三选一。
// 结算要两个条件同时满足：房间状态是 result 且对局视图里带了结算数据——
// 协议是宽松解码，快照里缺字段时不硬撑，按对局中处理（页面会显示等待提示）。

/** 房间页的三种渲染形态 */
export type RoomPageView = "lobby" | "match" | "result";

/** 按房间快照判断房间页此刻渲染哪一态 */
export function roomPageView(room: RoomSnapshot): RoomPageView {
  if (room.state === "lobby") {
    return "lobby";
  }
  if (room.state === "result" && room.match?.result !== undefined) {
    return "result";
  }
  return "match";
}

/** 房间页没有房间快照时的两种渲染形态 */
export type EmptyRoomView = "resuming_seat" | "no_room";

/**
 * 刷新后、凭据重连有结果之前，房间页不该误报「你还没有进入任何房间」：
 * 这个标签页还持久化着房间和凭据、且连接尚未就绪（连接中、断线重试中、
 * 已连上在等快照都算）时，按「正在回到座位」显示；重连的结果到了以后
 * 要么有房间数据，要么经「房间丢失/过期」通道回首页提示，都不会停留在这里。
 */
export function emptyRoomView(input: {
  persistedRoom: RoomSnapshot | undefined;
  credential: string | undefined;
  linkState: RoomLinkState;
}): EmptyRoomView {
  const waitingForReconnect =
    input.linkState !== "connected" &&
    shouldReconnect({
      room: input.persistedRoom,
      credential: input.credential,
      // 刷新后「主动离开」的标记必然是初始值（离开时连持久化都清掉了）
      detached: false,
    });
  return waitingForReconnect ? "resuming_seat" : "no_room";
}
