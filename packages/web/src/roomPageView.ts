import type { RoomSnapshot } from "@uno/client-core";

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
