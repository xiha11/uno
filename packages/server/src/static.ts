import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Context, Next } from "hono";

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json",
  ".mp3": "audio/mpeg",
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

// 返回请求处理器：按路径返回 root 下的文件，找不到时交给 next() 落到 404。
export function staticFileHandler(root: string) {
  const resolvedRoot = path.resolve(root);

  return async (c: Context, next: Next) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(c.req.path);
    } catch {
      return next();
    }
    if (pathname.endsWith("/")) {
      pathname += "index.html";
    }

    // 只放行 resolvedRoot 之内的路径，挡住 .. 目录穿越
    const target = path.join(resolvedRoot, pathname);
    if (!target.startsWith(resolvedRoot + path.sep)) {
      return next();
    }

    try {
      const info = await stat(target);
      const file = info.isDirectory()
        ? path.join(target, "index.html")
        : target;
      const body = await readFile(file);
      return new Response(body, {
        status: 200,
        headers: {
          "content-type": toMimeType(file),
          // index.html 不缓存，否则发版后浏览器会拿着旧入口去找已不存在的资源
          ...(path.basename(file) === "index.html"
            ? { "cache-control": "no-cache" }
            : {}),
        },
      });
    } catch {
      return next();
    }
  };
}
