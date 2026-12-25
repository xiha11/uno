import path from "node:path";
import process from "node:process";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";

const DEFAULT_PORT = 3000;

function resolvePort(rawPort: string | undefined): number {
  if (rawPort === undefined || rawPort === "") {
    return DEFAULT_PORT;
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`环境变量 PORT 无效："${rawPort}"，需要 1–65535 的整数`);
    process.exit(1);
  }
  return port;
}

// STATIC_DIR 优先；否则取 server 包同级的 web/dist。
// 从 import.meta.dirname（src 或 dist）上跳两级都落在 packages/，与工作目录无关。
function resolveStaticDir(): string {
  const fromEnv = process.env.STATIC_DIR;
  if (fromEnv !== undefined && fromEnv !== "") {
    return path.resolve(fromEnv);
  }
  return path.resolve(import.meta.dirname, "..", "..", "web", "dist");
}

const port = resolvePort(process.env.PORT);
const app = createApp({ staticDir: resolveStaticDir() });

// 不传 hostname，让 Node 监听所有网卡（:: 双栈），局域网访问和 Docker 端口映射都可用
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`UNO 服务已启动：http://0.0.0.0:${info.port}`);
});
