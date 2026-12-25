import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

function toMimeType(filePath: string): string {
  return (
    MIME_TYPES[path.extname(filePath).toLowerCase()] ??
    "application/octet-stream"
  );
}

export function createApp(options?: { staticDir?: string }) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ status: "ok" }));

  app.get("*", async (c, next) => {
    const requestPath = c.req.path;
    if (requestPath === "/api" || requestPath.startsWith("/api/")) {
      return next();
    }
    const staticDir = options?.staticDir;
    if (staticDir === undefined) {
      return next();
    }

    let pathname: string;
    try {
      pathname = decodeURIComponent(requestPath);
    } catch {
      return next();
    }
    if (pathname.endsWith("/")) {
      pathname += "index.html";
    }

    const root = path.resolve(staticDir);
    let target = path.join(root, pathname);
    if (!target.startsWith(root + path.sep)) {
      return next();
    }

    try {
      const info = await stat(target);
      if (info.isDirectory()) {
        target = path.join(target, "index.html");
      }
      const body = await readFile(target);
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": toMimeType(target),
          ...(path.basename(target) === "index.html"
            ? { "cache-control": "no-cache" }
            : {}),
        },
      });
    } catch {
      return next();
    }
  });

  return app;
}
