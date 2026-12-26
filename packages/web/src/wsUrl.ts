// 浏览器传输地址的推导规则：与页面同源，路径固定 /ws。
// 开发时 Vite 开发服务器把 /ws 代理到服务端（见 vite.config.ts）；
// 生产时页面与 WebSocket 同进程同端口，天然同源。按页面协议选 ws: 或 wss:。

export interface PageLocation {
  protocol: string;
  host: string;
}

export function resolveWebSocketUrl(location: PageLocation): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/ws`;
}
