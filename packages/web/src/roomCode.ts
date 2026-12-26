// 房间码输入的规范化：转大写、只保留房间码字符集里的字符、最多 4 位。
// 字符集和长度定义在 @uno/shared（字母数字去掉 0、O、1、I），经 @uno/client-core 再导出。
import { ROOM_CODE_CHARSET, ROOM_CODE_LENGTH } from "@uno/client-core";

const ALLOWED_CHARACTERS = new Set(ROOM_CODE_CHARSET);

/** 把输入规范化成房间码 */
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
