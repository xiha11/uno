# UNO

好友通过房间码联机、或单机游玩的 UNO 对战网页。对局玩法已实现：建房、添加 AI、三条房规、报 UNO、抓 UNO、质疑、断线托管与重连都能用，装好依赖后一条命令即可在浏览器里完整打一局。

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
| `@uno/server` | 服务器权威端：HTTP API、WebSocket、静态页面与健康检查 |
| `@uno/web` | 网页界面（React + Vite） |

依赖方向：`web → client-core → shared`，`server → shared`。`@uno/shared` 与 `@uno/client-core` 不允许任何第三方运行时依赖，由 `pnpm check:runtime-deps` 检查（本地与 CI 都会跑）。

## 开发

```sh
pnpm install
pnpm dev
```

打开 <http://localhost:5173>。`pnpm dev` 会并行启动两个进程：

- 服务端（`@uno/server`，默认端口 1357，`tsx watch` 运行，改动源码后自动重启）
- 网页端（Vite 开发服务器，默认端口 5173）

Vite 开发服务器把 `/api` 和 `/ws` 请求代理到 `http://127.0.0.1:$PORT` 的服务端，因此一条命令起两个进程、浏览器只访问 5173。服务端健康检查地址是 `http://127.0.0.1:1357/api/health`（经代理则为 `http://localhost:5173/api/health`）。

## 打一局（单机）

`pnpm dev` 后在浏览器打开 <http://localhost:5173>：

1. 填昵称（留空则随机分配）。
2. 点「单机」：自动建房并添加 1 名 AI。
3. 点「开始对局」。
4. 轮到自己时点手牌里的牌出牌；没有能出的牌时点摸牌堆；刚摸到的牌能出时点「打出这张牌」或「保留」。
5. 打出万能牌或 +4 后，在弹层里点一个颜色作为当前颜色。
6. 手牌剩两张时，出牌后在响应窗口内点「UNO!」报 UNO；被 +4 指到时可以点「质疑」。
7. 有人出完手牌后进入结算，显示获胜者与名次；房主可点「再来一局」回到大厅，或点「离开」回首页。

## 局域网联机

服务端监听所有网卡（`0.0.0.0`）。`pnpm start` 与 Docker 都是单进程单端口，同一局域网的设备直接打开 `http://<这台电脑的局域网地址>:1357`（改过 `PORT` 就用对应端口；局域网地址可用 `ipconfig` 或 `ip addr` 查看）。开发模式下页面由 Vite 提供（5173），Vite 默认只监听本机回环地址，局域网设备访问不到；要在局域网里玩，用 `pnpm build && pnpm start` 或 Docker。

加入房间有两种方式：

- 打开房主分享的加入链接。房主在大厅点「复制链接」得到；格式是 `<页面地址>#/join/<房间码>`，例如 `http://192.168.1.10:1357/#/join/AB2D`。房主要用局域网地址打开页面，链接里的地址其他设备才访问得到。
- 在首页输入 4 位房间码，点「加入」。

打开加入链接后确认房间码、填昵称，点「加入房间」即进入同一房间；人数不少于 2 后房主点「开始对局」。

## 横屏检查

人工检查，没有自动化：用浏览器开发者工具的设备模拟，或手机直接访问局域网地址。界面只支持横屏（见 [ADR-0005](docs/adr/0005-landscape-only-ui.md)），基准视口：844×390（手机横屏）、740×360（小横屏）、1280×720（桌面）；视口高大于宽（竖屏）时整页只显示「请横屏」，不渲染可操作的牌桌。

逐页检查首页、加入页、大厅、对局（牌桌）、结算。牌桌上的要点：

- 座位块位置固定（顶部三槽、左右各两槽、我在左下角），不随人数、手牌张数与对局阶段移动，换向后按出牌方向换位。
- 方向环颜色与当前颜色一致，箭头指出牌方向。
- 没有能出的牌时摸牌堆可点、上方提示「点击摸牌」，摸到的牌飞进手牌。
- 手牌排成扇形，可出的牌抬起并带发光描边，点牌即出。
- 操作区的阶段按钮（打出这张牌、保留、摸 N 张、质疑、UNO! 等）不被抬起的手牌盖住。
- 大厅与结算在横屏下可用。

横屏下页面不出滚动条、牌桌各区域互不压盖、手牌和操作按钮完整可见可点，即通过。

## 断线与托管

- 对局中断线：由 AI 立即托管，座位保留到对局结束；重连后立即收回控制权。
- 大厅断线：座位保留 60 秒，期间重连即回到座位。
- 房主断线超过 60 秒：房主转给加入最早的真人。
- 同一座位在别处连入：旧页面收到提示并回首页。
- 刷新或短暂断网：自动重连，回到原座位。

## 音效与背景音乐

对局里每件有意义的事都有一声短音，共 28 项，清单与触发条件在 `packages/web/src/soundCatalog.ts`：出牌按牌种各有音色，出牌、摸牌各有 4 个变体并随机微调音高，每次略有不同；我的动作和对手的听起来不同，对手的按座位方位偏向左或右声道；叠加时音调随累计罚摸张数升高。轮到自己做有时限的决定时另有只对自己响的提醒音效：轮到我出牌、+2/+4 指到我、该报 UNO、可以抓 UNO、可以跳牌，以及回合计时最后十秒的滴答（最后 3 秒变尖）。点按钮和点了不能出的牌有界面音。大厅里的一切与房间事务（有人进出、断线、重连）不配音。

行为要点：

- 音乐 / 音效两个开关都默认开启，选择存在 localStorage，刷新、换对局后保留；大厅一组在顶部居中一行，牌桌一组默认右上角，挡到座位块时挪到左上角菜单按钮旁。
- 声音要等浏览器的第一次点击之后才有：建房、单机、加入三个按钮点击即解锁；刷新后直接落回房间页时，页面上第一次点击（任意位置）也解锁。
- 页面切到后台立刻停，回前台自动恢复；音乐从暂停的位置继续，不从头播。
- 音效还没解码完时该响的音直接跳过，不排队补播；任何音频出错（加载、解码、被浏览器拦截）都静默，不影响对局。
- 长而响的音效（胜负、发牌、质疑、报 UNO、抓 UNO、提醒音效）响起时音乐短暂压低到约 60%；出牌、摸牌这类短音不压。

## 音效试听（开发模式）

`pnpm dev` 后打开 <http://localhost:5173/#/sounds>：音效表 28 项逐个播放（首次点击等音效预加载完成）；「试听条件」分区切换「我的 / 对手」与座位边听声像差别，0 轮换的「呼」可切正向 / 反向；「音乐」分区播放、暂停曲表选定曲与候选曲目，手动设循环起止，播放中改数值反复听接缝。这条路由只在开发模式挂载，线上构建不包含（直接访问回落首页）。

候选曲目文件不进仓库（`packages/web/public/sounds/candidates/` 被 `.gitignore` 忽略）：本机没有时，按 `packages/web/public/sounds/CREDITS.md` 里的 curl 命令下载到该目录，刷新试听页即可。

## 换音效与换曲

素材来源与许可证记在 `packages/web/public/sounds/CREDITS.md`（全部 CC0，可自由使用、无需署名）。曲目按场景配置在 `packages/web/src/musicCatalog.ts`——大厅、对局、结算各一个槽位（结算现在是空槽），循环点是数据（`loopStart` / `loopEnd`，秒；0 表示自动——解码后实测首尾非静音区间），换曲或调循环点只改这个文件。

换曲步骤（只收 CC0，曲表选定的一首进仓库、不超过 1MB）：

1. 转成立体声 128kbps MP3（整段不超过 60 秒）：

   ```sh
   ffmpeg -i 源.ogg -ac 2 -ar 44100 -b:a 128k 输出.mp3
   ```

2. 源曲超过 60 秒时先截一段循环段：把「循环段自己的末尾几秒」与「源曲里循环段起点之前的那几秒」做交叉淡化，首尾才接得上（直接硬截的循环点几乎一定有跳变）：

   ```sh
   ffmpeg -i 源.ogg -filter_complex "[0:a]atrim=start=循环起点前4秒:end=循环起点,asetpts=PTS-STARTPTS[pre];[0:a]atrim=start=循环终点-4:end=循环终点,asetpts=PTS-STARTPTS[tail];[0:a]atrim=start=循环起点:end=循环终点-4,asetpts=PTS-STARTPTS[body];[tail][pre]acrossfade=d=4:c1=tri:c2=tri[xf];[body][xf]concat=n=2:v=0:a=1[out]" -map "[out]" -ac 2 -ar 44100 -b:a 128k 输出.mp3
   ```

3. 文件放进 `packages/web/public/sounds/music/`，在 `musicCatalog.ts` 填路径与循环点，在 `CREDITS.md` 记一行来源（曲目页、作者、许可证、原始文件名、截取与转码参数）。

换一条音效（只收 CC0，音效合计不超过 300KB、不超过 60 个文件；转成单声道 96kbps MP3）：

1. 裁剪与转码（裁剪用 `-ss` / `-t`，淡入淡出用 `afade`，多段叠合用 `amix`）：

   ```sh
   ffmpeg -i 源.ogg -ac 1 -ar 44100 -b:a 96k 输出.mp3
   ```

2. 文件放进 `packages/web/public/sounds/`，在 `packages/web/src/soundCatalog.ts` 的音效表里加（或改）条目——变体的层与起点偏移、时长（毫秒）、是否压低音乐；在 `CREDITS.md` 记一行来源（来源页、许可证、原始文件名、裁剪与转码参数）。MP3 开头的编码静音交给播放器裁，不用预裁。

循环点不必一次剪准：开发模式打开 `#/sounds` 的音乐分区，播放中直接改循环起止的秒数反复听接缝，把听好的数值抄回 `musicCatalog.ts`（页面上有同样的提示）。MP3 编码会在首尾各带十几毫秒的静音，接缝仍不满意时微调 `loopStart` 跳过它，或加大交叉淡化窗口重新转码。

## 构建与运行

```sh
pnpm build
pnpm start
```

只有 `@uno/server` 和 `@uno/web` 有构建步骤：服务端用 esbuild 打包成单文件（`packages/server/dist/index.js`，依赖已内联，运行时不需要 node_modules），网页端用 Vite 产出静态文件（`packages/web/dist/`）；`@uno/shared` 与 `@uno/client-core` 没有构建步骤，入口直接指向 TypeScript 源码。`pnpm start` 以单进程、单端口同时提供网页页面（固定取自 `packages/web/dist`）和健康检查（默认 <http://localhost:1357>）。

可用的环境变量：

| 变量 | 作用 | 默认值 |
| --- | --- | --- |
| `PORT` | 服务端监听端口 | `1357` |
| `VITE_GAME_NAME` | 网页端显示的游戏名，构建期读取（构建前设置，或参照 `packages/web/.env.example`） | `UNO` |
| `VITE_SERVER_URL` | 服务器地址；`ws://`、`wss://` 开头原样使用，`http://`、`https://` 开头加上 `/ws` 路径，不配置时连接页面同源的 `/ws`，其它开头不合法（告警并退回同源）。构建期读取（见 `packages/web/.env.example`） | 页面同源 |

## Docker

```sh
docker build -t uno:dev .
docker run -d --rm --name uno -p 1357:1357 uno:dev
```

镜像内以非 root 用户运行，带 HEALTHCHECK。换一个宿主机端口跑：

```sh
docker run -d --rm --name uno -p 8080:8080 -e PORT=8080 uno:dev
```

健康检查（返回 `{"status":"ok"}` 即健康）：

```sh
curl http://localhost:1357/api/health
curl http://localhost:1357/
```

完整验证：浏览器打开 <http://localhost:1357>，按「打一局（单机）」的步骤完整打完一局。

## 发布

推送 `vX.Y.Z` 格式的 tag 会触发 `.github/workflows/release.yml`，构建镜像并推送到阿里云 ACR；预发布版在后面加连字符后缀，如 `v1.2.0-beta.1`。版本号以 tag 为准，各 `package.json` 不维护 `version`。

```sh
git tag v1.2.0
git push origin v1.2.0
```

镜像地址为 `<ACR_REGISTRY>/<ACR_NAMESPACE>/uno`，每次推送的 tag：

| 推送的 tag | 镜像 tag |
| --- | --- |
| `v1.2.0`，是最高的正式版 | `1.2.0` 和 `latest` |
| `v1.2.0`，已有更高的正式版 | 只有 `1.2.0` |
| `v1.2.0-beta.1` | 只有 `1.2.0-beta.1` |

`latest` 只跟最高的正式版走，所以重发旧版本不会把它拉回去。重新发布某个已有版本：在 Actions 页面手动运行 Release 工作流，`tag` 填该 tag；工作流检出 tag 对应的代码构建，界面上选的分支不影响结果。

仓库要配置四个 secrets：`ACR_REGISTRY`（镜像仓库主机名，如 `registry.cn-hangzhou.aliyuncs.com`）、`ACR_NAMESPACE`（命名空间）、`ACR_REGISTRY_USERNAME`、`ACR_REGISTRY_PASSWORD`。发布工作流不跑 lint 和测试，这些由 CI 单独跑，不会拦住发布。

## 代码导读

- `packages/shared/src/`：牌与规则引擎（`match.ts`）、协议消息（`protocol.ts`）、确定性随机数（`random.ts`）。
- `packages/client-core/src/`：连接与重连（`client.ts`）、房间与对局状态（`room.ts`）。
- `packages/server/src/`：入口（`index.ts`）、HTTP 路由（`app.ts`）、WebSocket（`ws.ts`）、房间与连接管理（`rooms.ts`、`connection.ts`）、AI 策略（`ai.ts`）。
- `packages/web/src/`：页面组件（`HomePage.tsx`、`RoomPage.tsx` 等）与界面状态。
- `packages/web/src/` 的音频：规则收在 `matchSounds.ts`（入口；事件音 `matchSounds.eventSounds.ts`、提醒音 `matchSounds.prompts.ts`、变体与声像 `matchSounds.variety.ts`），「什么时刻播什么」只改这里；数据在 `soundCatalog.ts`（音效表）、`musicCatalog.ts`（曲表与循环点）、`musicCandidates.ts`（候选清单）；播放通路在 `audioContext.ts`（上下文、增益线、解锁、下载与解码）与 `soundPlayer.ts` / `musicPlayer.ts` / `musicTarget.ts`（音效、音乐、音乐目标音量）；接入是 `useMatchSounds.ts`、`useMusic.ts` 两个 hook 与 `soundSettingsStore.ts`、`SoundToggles.tsx` 开关；试听页 `SoundsPage.tsx` 只在开发模式挂载。

测试和被测文件放在同一目录（如 `rooms.ts` 旁边是 `rooms.test.ts`）。依赖只能向下（`web → client-core → shared`、`server → shared`），由 `pnpm check:runtime-deps` 保证。

## 测试缝

- `packages/server/src/testing.ts`：`createTestServer` 在进程内启动服务器，`FakeClient` 代替真实连接，`createFakeClock` 与 `createFakeRandomSource` 注入时间和随机数——测试不占端口、不等真实时间，直接断言每个假客户端收到了什么。
- `packages/client-core/src/testing.ts`：`FakeTransport` 与 `createFakeClock`，在不连真实服务器的情况下测客户端核心。

新行为优先在服务器协议这一层测。界面层的牌桌布局（`tableLayout`）、手牌扇形（`handFan`）、头像推导（`avatarTraits`）、牌背扇（`opponentFan`）、弃牌偏转（`discardScatter`）也是纯函数、各有单测；React 组件、CSS 与动画不做自动化，按「横屏检查」的要点人工检查。音效与音乐的触发规则都在纯函数 `matchSounds`（音乐目标在 `musicTarget`）里测；播放器、组件与声音本身不做自动化。

## 协议

客户端与服务器之间的消息类型都定义在 `packages/shared/src/protocol.ts`；两端都从这里取类型，新增或调整消息先改这里。

## 规则引擎的确定性

对局由种子、房规、座位创建（`createMatch`）；随机数发生器的状态作为对局状态的一部分保存，同样的初始条件加同样的动作序列得到同样的结果。见 `packages/shared/src/random.ts`。

## 根脚本一览

| 脚本 | 作用 |
| --- | --- |
| `pnpm dev` | 并行启动服务端（tsx watch）与网页端（Vite） |
| `pnpm build` | 构建 `@uno/server` 与 `@uno/web`（另外两个包没有构建步骤） |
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

GitHub Actions（`.github/workflows/ci.yml`）在每次推送到任意分支、以及所有 Pull Request 时跑同一套命令。
