import type { CSSProperties } from "react";
import type { Color, PlayDirection } from "@uno/client-core";
import styles from "./DirectionRing.module.css";

// 方向环（issue #25 / ticket #29，照原型分支的 DirectionRing 重写）：弃牌堆
// 外圈带两个箭头的环，颜色 = 当前颜色（还没选色时用中性色），箭头指出牌
// 方向——正向按屏幕顺时针画，反向整组左右镜像。组件铺满外层容器，外层
// 负责按 layout.ring 定尺寸、按 metrics.ringStroke 换算线粗（viewBox 单位）。
// 环的方向语义（无障碍名称）由外层容器给（role="img"），SVG 本身按装饰
// 隐藏。方向翻转动画不在这里：调用处换 key 重播（样式见 CenterTable.module.css）。

export interface DirectionRingProps {
  /** 环的颜色：当前颜色；还没选色（null）时用中性色 */
  color: Color | null;
  /** 出牌方向：反向时整组左右镜像，箭头随之换向 */
  direction: PlayDirection;
  /** 环线粗细（viewBox 单位；像素粗细 × 100 ÷ 环径） */
  strokeWidth: number;
  /** 环线中心线的半径（viewBox 单位，viewBox 半径 50） */
  arcRadius?: number;
  /** 箭头三角沿半径方向的半高（viewBox 单位） */
  headHalfWidth?: number;
  /** 整个环（弧 + 箭头）绕中心顺时针转过的角度 */
  rotateDeg?: number;
  className?: string;
}

/** 环的颜色：当前颜色；还没选色（null）时是中性色（与文字同用一份变量） */
const COLOR_VAR: Record<Color, string> = {
  red: "var(--uno-card-red)",
  yellow: "var(--uno-card-yellow)",
  green: "var(--uno-card-green)",
  blue: "var(--uno-card-blue)",
};

const DEFAULT_ARC_RADIUS = 47;
const DEFAULT_HEAD_RATIO = 1.1;
const DEFAULT_ROTATE_DEG = 6;

/** SVG 角度：0° 在右、90° 在下（顺时针递增） */
function polar(degrees: number, radius: number): [number, number] {
  const rad = (degrees * Math.PI) / 180;
  return [50 + radius * Math.cos(rad), 50 + radius * Math.sin(rad)];
}

function arc(from: number, to: number, radius: number): string {
  const [sx, sy] = polar(from, radius);
  const [ex, ey] = polar(to, radius);
  const large = to - from > 180 ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

/** 箭头三角：尖在 tip，底边在 tip 后方（逆时针一侧），指向顺时针方向 */
function head(tip: number, radius: number, halfWidth: number): string {
  const [tx, ty] = polar(tip, radius);
  const [ax, ay] = polar(tip - 11, radius - halfWidth);
  const [bx, by] = polar(tip - 11, radius + halfWidth);
  return `${tx.toFixed(2)},${ty.toFixed(2)} ${ax.toFixed(2)},${ay.toFixed(2)} ${bx.toFixed(2)},${by.toFixed(2)}`;
}

// 两段弧各带一个箭头，右侧与左侧各留一个缺口
const ARCS: ReadonlyArray<{ from: number; to: number; tip: number }> = [
  { from: -160, to: -32, tip: -22 },
  { from: 20, to: 148, tip: 158 },
];

export default function DirectionRing({
  color,
  direction,
  strokeWidth,
  arcRadius = DEFAULT_ARC_RADIUS,
  headHalfWidth = DEFAULT_HEAD_RATIO * strokeWidth,
  rotateDeg = DEFAULT_ROTATE_DEG,
  className,
}: DirectionRingProps) {
  const ringColor = color === null ? "var(--uno-color-text)" : COLOR_VAR[color];
  const pieces = ARCS.map((piece) => (
    <g key={piece.tip}>
      <path
        d={arc(piece.from, piece.to, arcRadius)}
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <polygon
        points={head(piece.tip, arcRadius, headHalfWidth)}
        fill="currentColor"
      />
    </g>
  ));
  return (
    <svg
      viewBox="0 0 100 100"
      className={[
        styles.ring,
        direction === "backward" ? styles.backward : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ color: ringColor } satisfies CSSProperties}
      aria-hidden="true"
      focusable="false"
    >
      {rotateDeg === 0 ? (
        pieces
      ) : (
        <g transform={`rotate(${rotateDeg} 50 50)`}>{pieces}</g>
      )}
    </svg>
  );
}
