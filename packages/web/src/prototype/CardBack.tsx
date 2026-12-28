// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 一张牌背：画法与项目摸牌堆牌背同源（深色底 + 白边 + 虚线内框），中间加 UNO 椭圆标。
// 宽度吃 --proto-back-width（默认 24px）。
import type { CSSProperties } from "react";
import styles from "./CardBack.module.css";

export interface CardBackProps {
  className?: string;
  style?: CSSProperties;
}

export default function CardBack({ className, style }: CardBackProps) {
  return (
    <svg
      viewBox="0 0 60 90"
      className={[styles.back, className ?? ""].filter(Boolean).join(" ")}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="1.5"
        y="1.5"
        width="57"
        height="87"
        rx="6"
        fill="#10121f"
        stroke="#fff"
        strokeWidth="3"
      />
      <rect
        x="6"
        y="6"
        width="48"
        height="78"
        rx="4"
        fill="none"
        stroke="rgb(255 255 255 / 45%)"
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <ellipse
        cx="30"
        cy="45"
        rx="18"
        ry="12"
        fill="#fff"
        transform="rotate(-18 30 45)"
      />
      <text
        x="30"
        y="50"
        textAnchor="middle"
        fontSize="14"
        fontWeight="800"
        fontStyle="italic"
        fill="#d32f2f"
        transform="rotate(-18 30 45)"
      >
        UNO
      </text>
    </svg>
  );
}
