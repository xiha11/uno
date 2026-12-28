// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 方向环：弃牌堆外圈带箭头的环，颜色 = 当前颜色，箭头随出牌方向。
// 组件铺满外层容器（各变体自己定尺寸与位置）。
// 几何参数都有默认值（= 原来的写死值），不传时画法和以前完全一样。
import type { CSSProperties } from "react";
import type { Color, PlayDirection } from "@uno/client-core";
import styles from "./DirectionRing.module.css";

export interface DirectionRingProps {
  color: Color;
  direction?: PlayDirection;
  className?: string;
  style?: CSSProperties;
  /** 环线粗细（viewBox 单位，100 = 环径；默认 6） */
  strokeWidth?: number;
  /** 环线中心线的半径（viewBox 单位，viewBox 半径 50；默认 42） */
  arcRadius?: number;
  /** 箭头三角沿半径方向的半高（viewBox 单位；默认 8，即从环线中心向内外各伸 8） */
  headHalfWidth?: number;
  /** 整个环（弧 + 箭头）绕中心顺时针转过的角度（默认 0） */
  rotateDeg?: number;
}

const COLOR_VAR: Record<Color, string> = {
  red: "var(--uno-card-red)",
  yellow: "var(--uno-card-yellow)",
  green: "var(--uno-card-green)",
  blue: "var(--uno-card-blue)",
};

const DEFAULT_STROKE_WIDTH = 6;
const DEFAULT_ARC_RADIUS = 42;
const DEFAULT_HEAD_HALF_WIDTH = 8;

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
  direction = "forward",
  className,
  style,
  strokeWidth = DEFAULT_STROKE_WIDTH,
  arcRadius = DEFAULT_ARC_RADIUS,
  headHalfWidth = DEFAULT_HEAD_HALF_WIDTH,
  rotateDeg = 0,
}: DirectionRingProps) {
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
      style={{ color: COLOR_VAR[color], ...style }}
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
