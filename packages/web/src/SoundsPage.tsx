// 试听路由（issue #38，仅开发模式）：main.tsx 在 DEV 且 hash 为 #/sounds 时
// 动态 import 本文件，线上构建不打包它（线上访问 #/sounds 由 parseHash 回落到
// 首页）。页面分区按规格 #33 留好三块——音效表（本票）、试听条件（#39 加
// 「我的 / 对手」与座位边）、音乐（#46 本票：曲表选定曲与候选清单的播放、
// 暂停、循环点试听）。
// 音效表从 soundCatalog.ts 自动生成：每加一种音效，这里自动多一行。
import { useRef, useState } from "react";
import type { SoundEntry } from "./soundCatalog";
import { SOUND_CATALOG } from "./soundCatalog";
import { navigateToHash } from "./hashNavigate";
import { applyRichness } from "./matchSounds.variety";
import { SEAT_PAN_LEFT, SEAT_PAN_RIGHT } from "./matchSounds.eventSounds";
import { auditionSound } from "./soundAudition";
import {
  createLoopSource,
  MUSIC_CATALOG,
  resolveLoopEnd,
  type MusicTrack,
} from "./musicCatalog";
import { MUSIC_CANDIDATES } from "./musicCandidates";
import {
  loadAudio,
  masterOutput,
  unlockSounds,
  whenSoundsLoaded,
} from "./audioContext";
import { playSounds } from "./soundPlayer";
import styles from "./SoundsPage.module.css";

/** 试听视角：我的（清脆响一点）/ 对手（闷一点轻一点） */
type Perspective = "me" | "opponent";
/** 试听的座位边：我=居中，上=居中，左 −0.6，右 +0.6（规格丰富度一节；
 *  两界用规则模块导出的 SEAT_PAN_LEFT / SEAT_PAN_RIGHT，不写死数值） */
type SideChoice = "me" | "top" | "left" | "right";

const SIDE_PAN: Record<SideChoice, number> = {
  me: 0,
  top: 0,
  left: SEAT_PAN_LEFT,
  right: SEAT_PAN_RIGHT,
};

const PERSPECTIVE_LABEL: Record<Perspective, string> = {
  me: "我的",
  opponent: "对手",
};

const SIDE_LABEL: Record<SideChoice, string> = {
  me: "我",
  top: "上",
  left: "左",
  right: "右",
};

/** 编号 15（0 轮换）的扫声像方向：正向 = 条目默认（顺时针，左 → 右），
 *  反向把条目默认的起点与终点翻转（反向轮换时对局里就是这个方向） */
type SweepDirection = "forward" | "reverse";

const SWEEP_DIRECTION_LABEL: Record<SweepDirection, string> = {
  forward: "正向",
  reverse: "反向",
};

export default function SoundsPage() {
  // 首次点击时预加载还没完成，等它结束再播（期间显示加载提示）
  const [waitingLoad, setWaitingLoad] = useState(false);
  // 试听条件：视角与座位边（#39），决定待播项的 fromMe 与 pan
  const [perspective, setPerspective] = useState<Perspective>("me");
  const [side, setSide] = useState<SideChoice>("me");
  // 扫声像方向（编号 15 的「呼」）：条目默认正向，反向翻转起点与终点
  const [sweepDirection, setSweepDirection] =
    useState<SweepDirection>("forward");

  function handlePlay(entry: SoundEntry) {
    // 浏览器要求在手势里创建 AudioContext：第一次点击在此解锁（重复调用安全，
    // 也顺带恢复挂起的上下文、开始预加载）
    unlockSounds();
    // 走播放器正常的播放入口（与对局 hook 用同一个）。直接播会被「未解码完
    // 就跳过、不排队补播」吞掉——首次点击那一声就永远不响——所以先等预加载
    // 结束（已加载完时立即 resolve，失败也 resolve 不 reject）再交给它。
    // 对局路径不经过这里，行为不变。
    setWaitingLoad(true);
    void whenSoundsLoaded().then(() => {
      setWaitingLoad(false);
      // 丰富度机制与对局同源（matchSounds.applyRichness）：随机选变体、抖
      // 音高音量；视角与声像按「试听条件」分区的当前选择覆盖；条目默认带
      // 扫声像的（编号 15 的「呼」）按「正向 / 反向」选择放置
      const pending = applyRichness(auditionSound(entry), Math.random);
      const sweep =
        pending.panSweep !== undefined && sweepDirection === "reverse"
          ? { from: pending.panSweep.to, to: pending.panSweep.from }
          : pending.panSweep;
      playSounds([
        {
          ...pending,
          pan: SIDE_PAN[side],
          fromMe: perspective === "me",
          panSweep: sweep,
        },
      ]);
    });
  }

  function handleBackToHome() {
    // 开发工具，办法从简：改 hash 后整页刷新，回到正常应用
    navigateToHash("#/");
    window.location.reload();
  }

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>音效试听</h1>
      <p className={styles.note}>
        开发专用：音效表里每一项点「播放」试听一声。
      </p>
      <button
        type="button"
        className={styles.button}
        onClick={handleBackToHome}
      >
        回首页
      </button>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>音效表</h2>
        {waitingLoad && (
          <p className={styles.note} role="status">
            正在加载音效…
          </p>
        )}
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.numberCell}>
                编号
              </th>
              <th scope="col">时刻</th>
              <th scope="col">触发条件</th>
              <th scope="col">试听</th>
            </tr>
          </thead>
          <tbody>
            {SOUND_CATALOG.map((entry) => (
              <tr key={entry.id}>
                <td className={styles.numberCell}>{entry.number}</td>
                <td>{entry.moment}</td>
                <td>{entry.trigger}</td>
                <td>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => handlePlay(entry)}
                  >
                    播放
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>试听条件</h2>
        <div className={styles.choiceRow}>
          <span className={styles.note}>视角</span>
          {(Object.keys(PERSPECTIVE_LABEL) as Perspective[]).map((value) => (
            <button
              key={value}
              type="button"
              className={
                perspective === value
                  ? `${styles.button} ${styles.buttonActive}`
                  : styles.button
              }
              aria-pressed={perspective === value}
              onClick={() => setPerspective(value)}
            >
              {PERSPECTIVE_LABEL[value]}
            </button>
          ))}
        </div>
        <div className={styles.choiceRow}>
          <span className={styles.note}>座位边</span>
          {(Object.keys(SIDE_LABEL) as SideChoice[]).map((value) => (
            <button
              key={value}
              type="button"
              className={
                side === value
                  ? `${styles.button} ${styles.buttonActive}`
                  : styles.button
              }
              aria-pressed={side === value}
              onClick={() => setSide(value)}
            >
              {SIDE_LABEL[value]}
            </button>
          ))}
        </div>
        <div className={styles.choiceRow}>
          <span className={styles.note}>扫声像（编号 15）</span>
          {(Object.keys(SWEEP_DIRECTION_LABEL) as SweepDirection[]).map(
            (value) => (
              <button
                key={value}
                type="button"
                className={
                  sweepDirection === value
                    ? `${styles.button} ${styles.buttonActive}`
                    : styles.button
                }
                aria-pressed={sweepDirection === value}
                onClick={() => setSweepDirection(value)}
              >
                {SWEEP_DIRECTION_LABEL[value]}
              </button>
            ),
          )}
        </div>
        <p className={styles.note}>
          我的清脆响一点，对手闷一点轻一点；左、右座位分别偏左偏右，上与「我」居中。
          0 轮换的「呼」（编号
          15）按所选方向扫过左右——条目默认正向（顺时针，左到右）。
        </p>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>音乐</h2>
        <p className={styles.note}>
          循环起点 / 终点用秒填（0 = 自动：实测首尾非静音区间，与曲表数据的
          约定一致）；播放中改数值会立刻生效，反复听循环接缝。选定一首后， 把
          loopStart / loopEnd 的数值抄进{" "}
          <code>packages/web/src/musicCatalog.ts</code>
          （开发工具，不做自动写回）。
        </p>
        <p className={styles.note}>
          候选文件不进仓库（candidates 目录被 .gitignore
          忽略）：显示「未下载」时， 按{" "}
          <code>packages/web/public/sounds/CREDITS.md</code> 里的 curl
          命令下载到 <code>packages/web/public/sounds/candidates/</code>{" "}
          再刷新。
        </p>
        <MusicRow
          title={`曲表选定曲：${MUSIC_CATALOG.lobby?.title ?? "（未配置）"}`}
          file={MUSIC_CATALOG.lobby?.file ?? ""}
          initialLoop={MUSIC_CATALOG.lobby}
          meta="大厅与对局都用这一首（见 musicCatalog.ts）"
        />
        {MUSIC_CANDIDATES.map((candidate) => (
          <MusicRow
            key={candidate.file}
            title={candidate.title}
            file={candidate.file}
            meta={`${candidate.author} · 约 ${candidate.durationSeconds} 秒 · CC0 · ${candidate.note} · ${candidate.pageUrl}`}
          />
        ))}
      </section>
    </main>
  );
}

/** 一首曲目的试听行：播放 / 暂停、循环起止（秒）与接缝试听 */
function MusicRow(props: {
  title: string;
  file: string;
  meta: string;
  initialLoop?: MusicTrack;
}) {
  const [buffer, setBuffer] = useState<AudioBuffer | undefined>(undefined);
  const [status, setStatus] = useState<
    "idle" | "loading" | "ready" | "missing" | "error"
  >("idle");
  const [playing, setPlaying] = useState(false);
  const [loopStart, setLoopStart] = useState(props.initialLoop?.loopStart ?? 0);
  // 终点 0 = 自动（实测非静音末尾，与曲表数据的约定一致）；解码后换成实际
  // 时长显示
  const [loopEnd, setLoopEnd] = useState(props.initialLoop?.loopEnd ?? 0);
  const sourceRef = useRef<AudioBufferSourceNode | undefined>(undefined);

  function stopSource() {
    const current = sourceRef.current;
    sourceRef.current = undefined;
    if (current !== undefined) {
      try {
        current.stop();
        current.disconnect();
      } catch {
        // 已停止等：吞掉
      }
    }
    setPlaying(false);
  }

  /** 下载并解码（首播时一次，走 audioContext 的 loadAudio）；候选文件不在
   *  时标「未下载」（missing），下载或解码出错标「加载失败」（failed） */
  async function ensureBuffer(): Promise<AudioBuffer | undefined> {
    if (buffer !== undefined) {
      return buffer;
    }
    setStatus("loading");
    // 浏览器要求在手势里创建 AudioContext：首次点击解锁（重复调用安全）
    unlockSounds();
    const out = masterOutput();
    if (out === undefined) {
      setStatus("error");
      return undefined;
    }
    const result = await loadAudio(out.context, props.file);
    if (!result.ok) {
      setStatus(result.reason === "missing" ? "missing" : "error");
      return undefined;
    }
    setBuffer(result.buffer);
    setStatus("ready");
    return result.buffer;
  }

  async function handlePlay() {
    const decoded = await ensureBuffer();
    if (decoded === undefined) {
      return;
    }
    const out = masterOutput();
    if (out === undefined) {
      return;
    }
    stopSource();
    // 建循环源与「0 = 自动」的解析在 musicCatalog（与音乐播放器共用一份）：
    // 起点终点按曲表哨兵解析后从循环起点起播
    const source = createLoopSource(out.context, decoded, {
      file: props.file,
      title: props.title,
      loopStart,
      loopEnd,
    });
    source.connect(out.destination);
    source.start(0, source.loopStart);
    sourceRef.current = source;
    setPlaying(true);
  }

  /** 播放中改循环点立刻生效（AudioBufferSourceNode 支持中途修改） */
  function handleLoopChange(start: number, end: number) {
    setLoopStart(start);
    setLoopEnd(end);
    const current = sourceRef.current;
    if (current !== undefined && buffer !== undefined) {
      current.loopStart = start;
      current.loopEnd = resolveLoopEnd({ loopEnd: end }, buffer);
    }
  }

  const durationText =
    buffer !== undefined ? `${buffer.duration.toFixed(2)} 秒` : "未加载";
  return (
    <div className={styles.musicRow}>
      <button
        type="button"
        className={styles.button}
        onClick={playing ? stopSource : () => void handlePlay()}
      >
        {playing ? "暂停" : "播放"}
      </button>
      <div className={styles.musicInfo}>
        <p className={styles.note}>
          <strong>{props.title}</strong> — {durationText}
        </p>
        <p className={styles.note}>{props.meta}</p>
        {status === "loading" && (
          <p className={styles.note} role="status">
            正在加载…
          </p>
        )}
        {status === "missing" && (
          <p className={styles.note}>
            未下载：按 CREDITS.md 里的 curl 命令下载。
          </p>
        )}
        {status === "error" && (
          <p className={styles.note}>加载失败（下载或解码出错）。</p>
        )}
        {status === "ready" && buffer !== undefined && (
          <p className={styles.note}>
            循环起点{" "}
            <input
              className={styles.musicInput}
              type="number"
              step="0.01"
              min="0"
              max={buffer.duration}
              value={loopStart}
              onChange={(event) =>
                handleLoopChange(Number(event.target.value), loopEnd)
              }
            />{" "}
            秒 — 循环终点{" "}
            <input
              className={styles.musicInput}
              type="number"
              step="0.01"
              min="0"
              max={buffer.duration}
              value={loopEnd}
              onChange={(event) =>
                handleLoopChange(loopStart, Number(event.target.value))
              }
            />{" "}
            秒（0 = 自动）
          </p>
        )}
      </div>
    </div>
  );
}
