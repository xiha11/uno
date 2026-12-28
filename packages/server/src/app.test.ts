import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

const staticRoot = await mkdtemp(path.join(tmpdir(), "uno-server-test-"));
await writeFile(
  path.join(staticRoot, "index.html"),
  "<!doctype html><title>uno</title>",
  "utf8",
);
await writeFile(path.join(staticRoot, "app.js"), "console.log(1)", "utf8");
await writeFile(path.join(staticRoot, "ding.mp3"), new Uint8Array([1, 2, 3]));
const outsideRoot = await mkdtemp(path.join(tmpdir(), "uno-server-outside-"));
await writeFile(path.join(outsideRoot, "secret.txt"), "outside", "utf8");

afterAll(async () => {
  await rm(staticRoot, { recursive: true, force: true });
  await rm(outsideRoot, { recursive: true, force: true });
});

describe("健康检查", () => {
  it("健康检查返回 200 和 ok", async () => {
    const app = createApp();
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("未匹配的 /api 路径返回 404", async () => {
    const app = createApp();
    const res = await app.request("/api/nope");
    expect(res.status).toBe(404);
  });
});

describe("静态文件", () => {
  it("访问根路径返回 index.html 并带 no-cache", async () => {
    const app = createApp({ staticDir: staticRoot });
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).toBe("<!doctype html><title>uno</title>");
  });

  it("按路径返回目录内其他文件", async () => {
    const app = createApp({ staticDir: staticRoot });
    const res = await app.request("/app.js");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("console.log(1)");
  });

  it("音效文件按音频类型返回（audio/mpeg）", async () => {
    const app = createApp({ staticDir: staticRoot });
    const res = await app.request("/ding.mp3");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
  });

  it("文件不存在时返回 404", async () => {
    const app = createApp({ staticDir: staticRoot });
    const res = await app.request("/missing.txt");
    expect(res.status).toBe(404);
  });

  it("staticDir 不存在时根路径返回 404", async () => {
    const app = createApp({ staticDir: path.join(staticRoot, "no-such-dir") });
    const res = await app.request("/");
    expect(res.status).toBe(404);
  });

  it(".. 目录穿越拿不到 staticDir 之外的文件", async () => {
    const app = createApp({ staticDir: staticRoot });
    const relativeSegments = path
      .relative(staticRoot, path.join(outsideRoot, "secret.txt"))
      .split(path.sep)
      .map((segment) =>
        segment === ".." ? "%2e%2e" : encodeURIComponent(segment),
      );
    // 用 %2f 编码路径分隔符，URL 解析不会提前归一化，载荷能到达目录解析层
    const res = await app.request(`/${relativeSegments.join("%2f")}`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("outside");
  });
});
