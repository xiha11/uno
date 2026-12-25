import { Hono } from "hono";
import { staticFileHandler } from "./static.js";

export function createApp(options?: { staticDir?: string }) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ status: "ok" }));

  const serveFiles =
    options?.staticDir === undefined
      ? undefined
      : staticFileHandler(options.staticDir);
  app.get("*", async (c, next) => {
    const requestPath = c.req.path;
    // /api 下未匹配的路径保持 404，不落到静态文件
    if (
      serveFiles === undefined ||
      requestPath === "/api" ||
      requestPath.startsWith("/api/")
    ) {
      return next();
    }
    return serveFiles(c, next);
  });

  return app;
}
