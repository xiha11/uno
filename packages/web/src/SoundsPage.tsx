// 试听路由（issue #38，仅开发模式）：main.tsx 在 DEV 且 hash 为 #/sounds 时
// 动态 import 本文件，线上构建不打包它（线上访问 #/sounds 由 parseHash 回落到
// 首页）。页面分区按规格 #33 留好三块——音效表（本票）、试听条件（#39 加
// 「我的 / 对手」与座位边）、音乐（#46）——后面的票往对应分区里填，不改结构。
// 音效表从 soundCatalog.ts 自动生成：每加一种音效，这里自动多一行。
import { useState } from "react";
import type { SoundEntry } from "./soundCatalog";
import { SOUND_CATALOG } from "./soundCatalog";
import { navigateToHash } from "./hashNavigate";
import { applyRichness } from "./matchSounds";
import { auditionSound } from "./soundAudition";
import { playSounds, unlockSounds, whenSoundsLoaded } from "./soundPlayer";
import styles from "./SoundsPage.module.css";

/** 试听视角：我的（清脆响一点）/ 对手（闷一点轻一点） */
type Perspective = "me" | "opponent";
/** 试听的座位边：我与我=居中，上=居中，左 −0.6，右 +0.6（规格丰富度一节） */
type SideChoice = "my" | "top" | "left" | "right";

const SIDE_PAN: Record<SideChoice, number> = {
  my: 0,
  top: 0,
  left: -0.6,
  right: 0.6,
};

const PERSPECTIVE_LABEL: Record<Perspective, string> = {
  me: "我的",
  opponent: "对手",
};

const SIDE_LABEL: Record<SideChoice, string> = {
  my: "我",
  top: "上",
  left: "左",
  right: "右",
};

export default function SoundsPage() {
  // 首次点击时预加载还没完成，等它结束再播（期间显示加载提示）
  const [waitingLoad, setWaitingLoad] = useState(false);
  // 试听条件：视角与座位边（#39），决定待播项的 fromMe 与 pan
  const [perspective, setPerspective] = useState<Perspective>("me");
  const [side, setSide] = useState<SideChoice>("my");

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
      // 音高音量；视角与声像按「试听条件」分区的当前选择覆盖
      const pending = applyRichness(auditionSound(entry), Math.random);
      playSounds([
        { ...pending, pan: SIDE_PAN[side], fromMe: perspective === "me" },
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
        <p className={styles.note}>
          我的清脆响一点，对手闷一点轻一点；左、右座位分别偏左偏右，上与「我」居中。
        </p>
      </section>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>音乐</h2>
        <p className={styles.note}>
          音乐段（播放、暂停、循环点）由后续票加入。
        </p>
      </section>
    </main>
  );
}
