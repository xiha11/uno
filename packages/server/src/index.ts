import { createServer } from "node:http";
import path from "node:path";
import process from "node:process";
import { getRequestListener } from "@hono/node-server";
import { createApp } from "./app.js";
import { WEBSOCKET_PATH, attachWebSocketServer } from "./ws.js";

const DEFAULT_PORT = 1357;

// 空或缺省用默认端口；其余必须是 1–65535 的整数
function parsePort(rawPort: string | undefined): number {
  if (rawPort === undefined || rawPort === "") {
    return DEFAULT_PORT;
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`环境变量 PORT 无效："${rawPort}"，需要 1–65535 的整数`);
  }
  return port;
}

// 静态目录是与 server 包目录同级的 web/dist。
// 从 import.meta.dirname（src 或 dist）上跳两级都落在 packages/，与工作目录无关。
const staticDir = path.resolve(import.meta.dirname, "..", "..", "web", "dist");

let port: number;
try {
  port = parsePort(process.env.PORT);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const app = createApp({ staticDir });

// 不传 hostname，让 Node 监听所有网卡（:: 双栈），局域网访问和 Docker 端口映射都可用。
// 用 createServer 而不是 serve()：返回类型精确是 http.Server，ws 的升级事件才能挂上。
const server = createServer(getRequestListener(app.fetch));
server.listen(port, () => {
  console.log(`UNO 服务已启动：http://0.0.0.0:${port}`);
});

// WebSocket 与页面同进程同端口，客户端只开一条连接
attachWebSocketServer(server);
console.log(`WebSocket 端点：${WEBSOCKET_PATH}`);

server.on("error", (error) => {
  console.error(`UNO 服务启动失败：${error.message}`);
  process.exit(1);
});

// 容器里 node 是 PID 1，收到 SIGTERM 不会自己退出；主动关闭，docker stop 才能立即完成
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
