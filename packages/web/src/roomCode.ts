// 房间码输入的规范化：转大写、只保留房间码字符集里的字符、最多 4 位。
// 字符集与服务器（rooms.ts 的 ROOM_CODE_CHARSET）一致：字母数字去掉 0、O、1、I。

export const ROOM_CODE_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 4;

const ALLOWED_CHARACTERS = new Set(ROOM_CODE_CHARSET);

/** 把用户输入规范化成房间码 */
export function normalizeRoomCode(input: string): string {
  let result = "";
  for (const character of input.toUpperCase()) {
    if (ALLOWED_CHARACTERS.has(character)) {
      result += character;
    }
    if (result.length === ROOM_CODE_LENGTH) {
      break;
    }
  }
  return result;
}
