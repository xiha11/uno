// 原型（一次性代码，不进 main）：变体 A 座位块的徽章（纯函数），SeatBlock 用。
// 座位块的尺寸与位置不在这里：全部是视口常量，见 layoutMetrics.ts。
import type { Player } from "./prototypeState";

/** 一个座位的徽章文字，按 房主 / 托管中 / UNO! 的顺序 */
export function seatBadges(player: Player): string[] {
  return [
    ...(player.isHost ? ["房主"] : []),
    ...(player.takeover ? ["托管中"] : []),
    ...(player.handCount === 1 ? ["UNO!"] : []),
  ];
}
