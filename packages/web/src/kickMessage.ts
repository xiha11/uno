import type { KickedMessage } from "@uno/client-core";

// 被要求离开房间的提示文案（纯函数）：kicked 的 reason 决定显示哪句。

export type KickedReason = KickedMessage["reason"];

/** 被要求离开房间的提示文案 */
export function kickMessage(reason: KickedReason): string {
  return reason === "replaced"
    ? "这个座位已在别的页面连入"
    : "你已被房主移出房间";
}
