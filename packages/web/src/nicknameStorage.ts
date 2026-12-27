import type { RoomSnapshot } from "@uno/client-core";
import { randomNickname } from "./nickname";

// 昵称的持久化（web 层）：记住本浏览器上一次成功建房或加入时用的昵称，
// 下次打开首页或加入页时预填（profileStore 的初始值），没有记录时随机分配。
// 用浏览器级持久存储 localStorage（凭据与房间仍只保存在当前标签页，见
// credentialStorage.ts）；存储不可用（被禁用、写入抛异常）时静默退回：
// 读不到按无记录处理，写失败不影响进入房间。

/** 持久存储的最小接口；浏览器里传 localStorage，测试里传内存实现 */
export type PersistentStorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

const NICKNAME_KEY = "uno.nickname";

/** 读出记住的昵称；没有记录或存储不可用时返回 undefined */
export function readStoredNickname(
  storage: PersistentStorageLike,
): string | undefined {
  try {
    const value = storage.getItem(NICKNAME_KEY);
    // 空字符串不算记录（与「清空则随机分配」的输入框语义一致）
    return value === null || value === "" ? undefined : value;
  } catch {
    return undefined;
  }
}

/** 记住昵称；存储不可用时静默忽略 */
export function storeNickname(
  storage: PersistentStorageLike,
  nickname: string,
): void {
  try {
    storage.setItem(NICKNAME_KEY, nickname);
  } catch {
    // 静默退回：进入房间的流程不受存储影响
  }
}

/** 昵称输入框的初始值：有记住的昵称用它，没有记录时随机分配 */
export function initialNickname(
  storage: PersistentStorageLike,
  random: () => number = Math.random,
): string {
  return readStoredNickname(storage) ?? randomNickname(random);
}

/**
 * 成功进入房间（房间快照到达）后要记住的昵称：快照里「我」的座位上的昵称
 * （服务器剔除危险字符并去首尾空白后实际使用的那个）。找不到自己或昵称为空
 * 时不记住。
 */
export function nicknameToRemember(room: RoomSnapshot): string | undefined {
  const mine = room.seats.find(
    (seat) => seat.playerId === room.you.playerId,
  )?.nickname;
  return mine === undefined || mine === "" ? undefined : mine;
}
