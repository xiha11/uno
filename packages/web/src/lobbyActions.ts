import type { RoomSnapshot } from "@uno/client-core";

// 大厅房主动作的纯函数：给定房间快照判断「添加 AI」「开始对局」是否可用、不可用因为什么。
// 规则来自规格「进入与大厅」与 #6：只有房主能做这两个动作；房间最多 8 个座位；
// 开始对局至少要 2 名玩家；只有在大厅里才能调整座位和开始。

/** 座位上限（与服务器 MAX_SEATS 一致） */
export const MAX_SEATS = 8;

/** 「开始对局」不可用的原因 */
export type StartMatchBlocker =
  | "not_host" // 不是房主（界面上房主才显示按钮）
  | "not_in_lobby" // 房间不在大厅状态
  | "not_enough_players"; // 玩家不足 2 名

/** 「添加 AI」不可用的原因 */
export type AddAiBlocker =
  | "not_host" // 不是房主（界面上房主才显示按钮）
  | "room_full"; // 座位已满

/** 「开始对局」为什么不可用；undefined 表示可用。不可用原因按服务器检查顺序返回第一个 */
export function startMatchBlocker(
  room: RoomSnapshot,
): StartMatchBlocker | undefined {
  if (room.you.playerId !== room.hostPlayerId) {
    return "not_host";
  }
  if (room.state !== "lobby") {
    return "not_in_lobby";
  }
  if (room.seats.length < 2) {
    return "not_enough_players";
  }
  return undefined;
}

/** 「添加 AI」为什么不可用；undefined 表示可用 */
export function addAiBlocker(room: RoomSnapshot): AddAiBlocker | undefined {
  if (room.you.playerId !== room.hostPlayerId) {
    return "not_host";
  }
  if (room.seats.length >= MAX_SEATS) {
    return "room_full";
  }
  return undefined;
}
