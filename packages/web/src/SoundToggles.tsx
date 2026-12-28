import { playUiSound } from "./soundPlayer";
import { useSoundSettingsStore } from "./soundSettingsStore";
import styles from "./SoundToggles.module.css";

// 音乐与音效两个开关（#45）：音符图标管音乐、喇叭图标管音效，SVG 自绘
// （照 Avatar 的内联 svg 写法：装饰不进无障碍树，可访问名称放在按钮上）、
// 不引图标库。每个是 <button type="button" aria-pressed>，按下状态随开关
// 变化；关闭时图标加一条斜线（声波弧收起），整钮再降一点透明度。
// 状态存 localStorage（soundSettingsStore，刷新和换对局都保留），都默认开。
// 界面音（清单 #27）：点击开关响一声轻「嗒」（受音效开关约束）——音效开关
// 从关到开的确认音由播放器在 setSoundEffectEnabled 里播（同一个音），不重复响；
// 从开到关的这次点击之后音效已关，「之后不再播」，所以不出声。
// 摆位归使用方：牌桌摆进 tableLayout.soundToggles 矩形（默认右上角、挡到
// 座位槽时改放菜单按钮旁），大厅放自己的行容器，本组件铺满父容器。

/** 双八分音符：横梁 + 两根符杆（描边）+ 两个符头（填充） */
function MusicIcon({ enabled }: { enabled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M9 17.5V5.5l10-2v12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="6.5" cy="17.5" r="2.5" fill="currentColor" />
      <circle cx="16.5" cy="15.5" r="2.5" fill="currentColor" />
      {!enabled && (
        <line
          x1="4"
          y1="4"
          x2="20"
          y2="20"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/** 喇叭：主体（填充）+ 声波弧（描边）；关闭时声波收起、加斜线 */
function SoundEffectIcon({ enabled }: { enabled: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4Z" fill="currentColor" />
      {enabled && (
        <path
          d="M15 9a4.5 4.5 0 0 1 0 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
      {!enabled && (
        <line
          x1="4"
          y1="4"
          x2="20"
          y2="20"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export default function SoundToggles() {
  const musicEnabled = useSoundSettingsStore((state) => state.musicEnabled);
  const soundEffectEnabled = useSoundSettingsStore(
    (state) => state.soundEffectEnabled,
  );
  const setMusicEnabled = useSoundSettingsStore(
    (state) => state.setMusicEnabled,
  );
  const setSoundEffectEnabled = useSoundSettingsStore(
    (state) => state.setSoundEffectEnabled,
  );

  function handleToggleMusic(): void {
    setMusicEnabled(!musicEnabled);
    // 按钮按下轻「嗒」（清单 #27，受音效开关约束）；音乐开关本身由 useMusic
    // 同步给音乐播放器（关则淡出、开则淡入）
    playUiSound("uiClick");
  }

  function handleToggleSoundEffect(): void {
    // 开：播放器立刻播一声确认（复用按钮按下音）；关：立刻停掉在播的
    // 音效、之后不再播（见 soundPlayer.setSoundEffectEnabled）
    setSoundEffectEnabled(!soundEffectEnabled);
  }

  return (
    <div className={styles.group}>
      <button
        type="button"
        className={styles.toggle}
        aria-pressed={musicEnabled}
        aria-label="背景音乐"
        onClick={handleToggleMusic}
      >
        <MusicIcon enabled={musicEnabled} />
      </button>
      <button
        type="button"
        className={styles.toggle}
        aria-pressed={soundEffectEnabled}
        aria-label="音效"
        onClick={handleToggleSoundEffect}
      >
        <SoundEffectIcon enabled={soundEffectEnabled} />
      </button>
    </div>
  );
}
