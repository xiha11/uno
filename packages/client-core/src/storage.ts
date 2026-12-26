import type { RoomSnapshot } from "@uno/shared";

// 平台存储接口：读写重连凭据字符串与当前房间快照。
// web 用当前标签页的会话存储实现，小游戏将来用 wx.setStorageSync 实现。

export interface CredentialStorage {
  /** 读出凭据；不存在时返回 undefined */
  read(): string | undefined;
  /** 写入凭据，覆盖旧值 */
  write(value: string): void;
  /** 忘掉凭据 */
  clear(): void;
}

/** 房间状态的持久化：存最近一份采纳的快照，刷新后凭它判断这个标签页还有没有房间 */
export interface RoomStorage {
  /** 读出房间快照；不存在（或内容损坏）时返回 undefined */
  read(): RoomSnapshot | undefined;
  /** 写入快照，覆盖旧值 */
  write(room: RoomSnapshot): void;
  /** 忘掉房间 */
  clear(): void;
}
