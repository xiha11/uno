// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 座位分配（纯函数）：只决定「每个对手在哪条边、边内第几个」，像素位置由各变体自己算。
// 我固定在左下角；对手从我开始按出牌方向绕行（forward = 屏幕顺时针：左 → 上 → 右）。
//   2 人：对手在顶部中央；3 人：左、右各一个；4–8 人：分布在左、上、右（每边最多 3 个）。
import type { PlayDirection } from "@uno/client-core";
import type { Player } from "./prototypeState";

export type SeatSide = "top" | "left" | "right";

export interface SeatSlot {
  player: Player;
  side: SeatSide;
  /** 这条边上的序号：左边自下而上、顶边自左而右、右边自上而下（都是顺时针方向） */
  index: number;
  /** 这条边上的座位总数 */
  total: number;
}

/** 对手数 → [左, 上, 右] 各几个 */
const SPLIT: Record<number, readonly [number, number, number]> = {
  1: [0, 1, 0],
  2: [1, 0, 1],
  3: [1, 1, 1],
  4: [1, 2, 1],
  5: [1, 3, 1],
  6: [2, 2, 2],
  7: [2, 3, 2],
};

/** 返回与对手出牌顺序对应的槽位（不含我；players[1] 是我的下家） */
export function seatSlots(
  players: ReadonlyArray<Player>,
  direction: PlayDirection = "forward",
): SeatSlot[] {
  const opponents = players.slice(1);
  const [left, top, right] = SPLIT[opponents.length] ?? [2, 3, 2];
  const slots: SeatSlot[] = [];
  let cursor = 0;
  const take = (side: SeatSide, total: number): void => {
    for (let index = 0; index < total; index += 1) {
      slots.push({ player: opponents[cursor], side, index, total });
      cursor += 1;
    }
  };
  take("left", left);
  take("top", top);
  take("right", right);
  if (direction === "forward") {
    return slots;
  }
  // 逆时针：整体镜像（左右互换、边内顺序颠倒），出牌顺序仍与槽位顺序一致
  return slots.reverse().map((slot): SeatSlot => ({
    ...slot,
    side:
      slot.side === "left" ? "right" : slot.side === "right" ? "left" : "top",
    index: slot.total - 1 - slot.index,
  }));
}
