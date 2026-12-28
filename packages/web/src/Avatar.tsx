import type { CSSProperties } from "react";
import type { AvatarTraits } from "./avatarTraits";
import styles from "./Avatar.module.css";

// 座位头像（ticket #28，照原型分支的 Avatar 重写）：按玩家 id 确定性推导的
// 特征（SeatLayer 用 distinctAvatarTraits 按座位顺序算好传入，撞车的 hue
// 错开，GLOSSARY「头像」：默认按玩家随机生成、各不相同）画成的小怪兽，
// SVG 自绘、不联网不加依赖、不提供上传更换。待机动效：呼吸 + 轻微摆动
// （根元素）与眨眼（眼睛组），周期与相位也由玩家 id 推导；轮到该玩家时
// 呼吸加快并加发光环。纯装饰：aria-hidden，不进无障碍树（座位的无障碍
// 名称由 SeatLayer 给出）。尺寸吃牌桌根元素下发的 --uno-avatar-size
// （tableLayout.metrics.avatar，边框画在尺寸内）。

export interface AvatarProps {
  /** 头像特征：SeatLayer 用 distinctAvatarTraits 按玩家 id 推导后传入 */
  traits: AvatarTraits;
  /** 轮到该玩家：动效更明显（呼吸加快）并发光环 */
  active?: boolean;
  className?: string;
}

/** 三种身体形状（64×64 视图框的路径） */
const BODY_SHAPES: ReadonlyArray<string> = [
  "M32 8 C50 8 58 20 58 36 C58 52 48 60 32 60 C16 60 6 52 6 36 C6 20 14 8 32 8 Z",
  "M32 6 C46 6 56 22 56 40 C56 54 46 60 32 60 C18 60 8 54 8 40 C8 22 18 6 32 6 Z",
  "M14 12 H50 Q58 12 58 20 V48 Q58 58 48 58 H16 Q6 58 6 48 V20 Q6 12 14 12 Z",
];

/** 眼睛数 → 各只眼睛的 x 坐标 */
const EYE_X: Record<1 | 2 | 3, ReadonlyArray<number>> = {
  1: [32],
  2: [24, 40],
  3: [20, 32, 44],
};

function MonsterArt({ traits }: { traits: AvatarTraits }) {
  const body = `hsl(${traits.hue} 62% 54%)`;
  const dark = `hsl(${traits.hue} 60% 36%)`;
  const light = `hsl(${traits.hue} 70% 80%)`;
  const eyeRadius = traits.eyes === 1 ? 8 : 5.5;
  return (
    <svg
      viewBox="0 0 64 64"
      className={styles.art}
      aria-hidden="true"
      focusable="false"
    >
      {traits.horns === 1 && (
        <>
          <rect x="30.5" y="4" width="3" height="12" fill={dark} />
          <circle cx="32" cy="5" r="4" fill={dark} />
        </>
      )}
      {traits.horns === 2 && (
        <>
          <path d="M14 22 L10 6 L24 14 Z" fill={dark} />
          <path d="M50 22 L54 6 L40 14 Z" fill={dark} />
        </>
      )}
      <path d={BODY_SHAPES[traits.body]} fill={body} />
      <ellipse cx="32" cy="46" rx="14" ry="9" fill={light} opacity="0.45" />
      {traits.spots.map(([x, y, r], index) => (
        <circle key={index} cx={x} cy={y} r={r} fill={dark} opacity="0.5" />
      ))}
      <g className={styles.eyes}>
        {EYE_X[traits.eyes].map((x) => (
          <g key={x}>
            <circle cx={x} cy="29" r={eyeRadius} fill="#fff" />
            <circle cx={x + 1} cy="30" r={eyeRadius * 0.45} fill="#1a1c2e" />
            <circle cx={x + 2} cy="28.5" r="1" fill="#fff" />
          </g>
        ))}
      </g>
      {traits.mouth === 0 && (
        <path
          d="M24 43 Q32 49 40 43"
          stroke={dark}
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {traits.mouth === 1 && <path d="M22 42 Q32 53 42 42 Z" fill={dark} />}
      {traits.mouth === 2 && (
        <path
          d="M24 45 Q28 41 32 45 T40 45"
          stroke={dark}
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export default function Avatar({
  traits,
  active = false,
  className,
}: AvatarProps) {
  const vars = {
    "--av-breathe": `${traits.breatheDuration}s`,
    "--av-blink": `${traits.blinkDuration}s`,
    "--av-blink-delay": `${traits.blinkDelay}s`,
  } as CSSProperties;
  return (
    <span
      className={[styles.root, active ? styles.active : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      style={vars}
      aria-hidden="true"
    >
      <MonsterArt traits={traits} />
    </span>
  );
}
