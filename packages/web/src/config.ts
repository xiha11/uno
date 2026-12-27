import { resolveServerUrl } from "./wsUrl";

export const DEFAULT_GAME_NAME = "UNO";

export function resolveGameName(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : DEFAULT_GAME_NAME;
}

export const gameName = resolveGameName(import.meta.env.VITE_GAME_NAME);

// 服务器地址（VITE_SERVER_URL）：解析非法时告警并退回页面同源（用户故事 103）。
// 告警只在该配置项被设置且写错时出现一次，指向写法示例。
const serverUrlResolution = resolveServerUrl(import.meta.env.VITE_SERVER_URL);
if (serverUrlResolution.kind === "invalid") {
  console.warn(
    `VITE_SERVER_URL 配置不合法（${serverUrlResolution.value}），` +
      "需要 ws://、wss://、http:// 或 https:// 开头，已改用页面同源地址",
  );
}

/** 配置的服务器地址对应的 WebSocket 地址；undefined 表示用页面同源地址 */
export const serverWebSocketUrl: string | undefined =
  serverUrlResolution.kind === "ok" ? serverUrlResolution.url : undefined;
