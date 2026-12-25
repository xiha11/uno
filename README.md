# UNO

好友通过房间码联机、或单人加 AI 游玩的 UNO 对战网页。当前进度是工程骨架：pnpm workspace、可部署的空壳（健康检查与占位页面）和全套检查流水线，对局玩法尚未开始。

- 术语表：[GLOSSARY.md](GLOSSARY.md)（对局、房间、座位、真人、AI 等词的固定用法）
- 架构决策：[docs/adr/](docs/adr/)（服务器权威主持对局、客户端拆成无界面核心与网页界面两层）

## 环境要求

- Node.js 24（仓库里有 `.nvmrc`）
- pnpm，版本以根 `package.json` 的 `packageManager` 字段为准（当前 `pnpm@12.21.0`）

## 仓库结构

pnpm workspace，四个包都在 `packages/` 下：

| 包 | 职责 |
| --- | --- |
| `@uno/shared` | 对局规则与协议等与运行端无关的领域代码 |
| `@uno/client-core` | 无界面的客户端核心：连接、重连、房间与对局状态 |
| `@uno/server` | 服务器权威端：提供 HTTP API、静态页面与健康检查 |
| `@uno/web` | 网页界面（React + Vite） |

依赖方向：`web → client-core → shared`，`server → shared`。`@uno/shared` 与 `@uno/client-core` 不允许任何第三方运行时依赖，由 `pnpm check:runtime-deps` 检查（本地与 CI 都会跑）。

## 开发

```sh
pnpm install
pnpm dev
```

打开 <http://localhost:5173>。`pnpm dev` 会并行启动两个进程：

- 服务端（`@uno/server`，默认端口 3000，`tsx watch` 运行，改动源码后自动重启）
- 网页端（Vite 开发服务器，默认端口 5173）

Vite 开发服务器把 `/api` 和 `/ws` 请求代理到 `http://127.0.0.1:$PORT` 的服务端，因此一条命令起两个进程、浏览器只访问 5173。服务端健康检查地址是 `http://127.0.0.1:3000/api/health`（经代理则为 `http://localhost:5173/api/health`）。

## 构建与运行

```sh
pnpm build
pnpm start
```

`pnpm build` 产出服务端的单文件包（`packages/server/dist/index.js`，依赖已内联，运行时不需要 node_modules）和网页端静态文件（`packages/web/dist/`）。`pnpm start` 以单进程、单端口同时提供网页页面和健康检查（默认 <http://localhost:3000>）。

可用的环境变量：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `PORT` | 服务端监听端口 | `3000` |
| `STATIC_DIR` | 网页端静态文件目录，不设时取 server 包同级的 `web/dist` | 无 |
| `VITE_GAME_NAME` | 网页端显示的游戏名，构建期读取（构建前设置，或参照 `packages/web/.env.example`） | `UNO` |

## Docker

```sh
docker build -t uno:dev .
docker run -d --rm --name uno -p 3000:3000 uno:dev
```

镜像内以非 root 用户运行，带 HEALTHCHECK。换一个宿主机端口跑：

```sh
docker run -d --rm --name uno -p 8080:8080 -e PORT=8080 uno:dev
```

验证（返回 `{"status":"ok"}` 即健康）：

```sh
curl http://localhost:3000/api/health
curl http://localhost:3000/
```

## 根脚本一览

| 脚本 | 作用 |
| --- | --- |
| `pnpm dev` | 并行启动服务端（tsx watch）与网页端（Vite） |
| `pnpm build` | 按依赖顺序构建所有包 |
| `pnpm start` | 运行构建产物（单进程单端口） |
| `pnpm lint` | ESLint 检查 |
| `pnpm format` | Prettier 格式化 |
| `pnpm format:check` | Prettier 格式检查 |
| `pnpm typecheck` | 各包 TypeScript 类型检查 |
| `pnpm test` | Vitest 跑全部测试 |
| `pnpm test:watch` | Vitest 监听模式 |
| `pnpm check:runtime-deps` | 检查 `@uno/shared` 与 `@uno/client-core` 无第三方运行时依赖 |

## 检查与 CI

提交前在本地跑这一套：

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm check:runtime-deps
```

GitHub Actions（`.github/workflows/ci.yml`）在推送到 `main` 和所有 Pull Request 时跑同一套命令。
