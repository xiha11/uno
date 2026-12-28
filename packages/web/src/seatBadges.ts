import type { RoomSeat, RoomSnapshot } from "@uno/client-core";

// 大厅座位徽章（纯函数，从 RoomPage 抽出以便测试）：
// 房主 / 我 / AI / 托管中（对局中断线由 AI 代替决策）/ 连接中断。

export interface SeatBadge {
  text: string;
  /** 断线标记：用醒目的错误色显示 */
  disconnected?: boolean;
}

/**
 * 房主徽章：playerId 是房主时返回「房主」，否则 undefined。
 * 大厅座位列表、牌桌座位块与结算名次行共用这一份文案（对局中房主转移后
 * 界面上跟快照走）。
 */
export function hostBadge(
  playerId: string,
  hostPlayerId: string,
): SeatBadge | undefined {
  return playerId === hostPlayerId ? { text: "房主" } : undefined;
}

/** 一个座位该显示的徽章，按 房主 → 我 → AI → 托管中 → 连接中断 排列 */
export function seatBadges(seat: RoomSeat, room: RoomSnapshot): SeatBadge[] {
  const badges: SeatBadge[] = [];
  const host = hostBadge(seat.playerId, room.hostPlayerId);
  if (host !== undefined) {
    badges.push(host);
  }
  if (seat.playerId === room.you.playerId) {
    badges.push({ text: "我" });
  }
  if (seat.isAi) {
    badges.push({ text: "AI" });
  }
  if (seat.takeover) {
    badges.push({ text: "托管中" });
  }
  if (!seat.connected) {
    badges.push({ text: "连接中断", disconnected: true });
  }
  return badges;
}
