import type { RoomSeat, RoomSnapshot } from "@uno/client-core";

// 座位操作的纯函数：给定房间快照判断界面上显示哪些操作按钮。
// 规则来自规格「进入与大厅」：房主可以移出别人，不对自己显示，非房主看不到。

/** 这个座位上是否显示「移出」按钮：只有房主能移出，且不能移出自己 */
export function canRemoveSeat(room: RoomSnapshot, seat: RoomSeat): boolean {
  return (
    room.you.playerId === room.hostPlayerId &&
    seat.playerId !== room.you.playerId
  );
}
