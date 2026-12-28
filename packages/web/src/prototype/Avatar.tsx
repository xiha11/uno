// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 按玩家 id 确定性生成的随机头像：三种风格（小怪兽 / 表情脸 / 首字圆形），纯 SVG/CSS。
// idle 动画：呼吸+轻微摆动（根元素）、眨眼（眼睛组）；轮到该玩家时更快更明显并发光。
// 尺寸吃外层的 --proto-avatar-size（默认 40px）。
import type { CSSProperties } from "react";
import { avatarTraits, type AvatarTraits } from "./avatarTraits";
import type { AvatarStyle } from "./prototypeState";
import styles from "./Avatar.module.css";

export interface AvatarProps {
  playerId: string;
  nickname: string;
  style: AvatarStyle;
  /** 轮到该玩家：动画更明显 + 发光环 */
  active?: boolean;
  className?: string;
}

const BODY_SHAPES: ReadonlyArray<string> = [
  "M32 8 C50 8 58 20 58 36 C58 52 48 60 32 60 C16 60 6 52 6 36 C6 20 14 8 32 8 Z",
  "M32 6 C46 6 56 22 56 40 C56 54 46 60 32 60 C18 60 8 54 8 40 C8 22 18 6 32 6 Z",
  "M14 12 H50 Q58 12 58 20 V48 Q58 58 48 58 H16 Q6 58 6 48 V20 Q6 12 14 12 Z",
];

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

function FaceArt({ traits }: { traits: AvatarTraits }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={styles.art}
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="32" cy="34" r="27" fill={traits.skin} />
      <path
        d="M5 34 C5 14 18 3 32 3 C46 3 59 14 59 34 L53 34 C53 22 44 13 32 13 C20 13 11 22 11 34 Z"
        fill={traits.hair}
      />
      <circle cx="17" cy="43" r="3.5" fill="#ef7c7c" opacity="0.45" />
      <circle cx="47" cy="43" r="3.5" fill="#ef7c7c" opacity="0.45" />
      <path
        d="M20 29 L27 27"
        stroke={traits.hair}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M37 27 L44 29"
        stroke={traits.hair}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <g className={styles.eyes}>
        <circle cx="24" cy="35" r="3" fill="#1a1c2e" />
        <circle cx="40" cy="35" r="3" fill="#1a1c2e" />
      </g>
      {traits.mouth === 0 && (
        <path
          d="M24 44 Q32 50 40 44"
          stroke="#5d4037"
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {traits.mouth === 1 && <path d="M22 43 Q32 54 42 43 Z" fill="#b71c1c" />}
      {traits.mouth === 2 && <circle cx="32" cy="46" r="4" fill="#5d4037" />}
    </svg>
  );
}

export default function Avatar({
  playerId,
  nickname,
  style,
  active = false,
  className,
}: AvatarProps) {
  const traits = avatarTraits(playerId);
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
      {style === "initial" ? (
        <span
          className={styles.initial}
          style={{ backgroundColor: `hsl(${traits.hue} 60% 42%)` }}
        >
          {nickname.slice(0, 1)}
        </span>
      ) : style === "face" ? (
        <FaceArt traits={traits} />
      ) : (
        <MonsterArt traits={traits} />
      )}
    </span>
  );
}
