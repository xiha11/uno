// 浏览器传输地址的推导规则：默认与页面同源，路径固定 /ws；可用配置项
// VITE_SERVER_URL 指向别的服务器（用户故事 103）。开发时 Vite 开发服务器把 /ws
// 代理到服务端（见 vite.config.ts）；生产时页面与 WebSocket 同进程同端口。
// 同源按页面协议选 ws: 或 wss:。

export interface PageLocation {
  protocol: string;
  host: string;
}

export function resolveWebSocketUrl(location: PageLocation): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws`;
}

/** 配置的服务器地址（VITE_SERVER_URL）的解析结果 */
export type ServerUrlResolution =
  | { kind: "unset" }
  /** 已校验的 WebSocket 地址，直接使用 */
  | { kind: "ok"; url: string }
  /** 四种协议开头都不是；调用方告警并退回同源 */
  | { kind: "invalid"; value: string };

/**
 * 把配置的服务器地址解析成 WebSocket 地址：
 * - 未配置或空白：unset（用页面同源地址）
 * - ws:// 或 wss:// 开头：原样使用
 * - http:// 或 https:// 开头：换成 ws:// 或 wss:// 并加上 /ws 路径
 *   （去掉末尾斜杠，避免出现 //ws）
 * - 其它：invalid，由调用方打 warning 并退回同源
 */
export function resolveServerUrl(
  value: string | undefined,
): ServerUrlResolution {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed === "") {
    return { kind: "unset" };
  }
  if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) {
    return { kind: "ok", url: trimmed };
  }
  if (trimmed.startsWith("http://")) {
    const host = trimmed.slice("http://".length).replace(/\/+$/, "");
    return { kind: "ok", url: `ws://${host}/ws` };
  }
  if (trimmed.startsWith("https://")) {
    const host = trimmed.slice("https://".length).replace(/\/+$/, "");
    return { kind: "ok", url: `wss://${host}/ws` };
  }
  return { kind: "invalid", value: trimmed };
}
