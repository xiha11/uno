import type { CSSProperties } from "react";
import styles from "./CardBack.module.css";

// 一张牌背（issue #25 横屏牌桌，照原型分支的 CardBack 重写）：SVG 画的
// 深色底 + 白边 + 虚线内框 + UNO 椭圆标，画法与旧版 CSS 牌背同源。
// 宽度吃 --uno-back-width（牌桌根元素按布局下发对手牌背宽；摸牌堆在使用处
// 覆盖成自己的牌背宽），高按 2:3 比例跟随。#28 的对手牌背和 #29 的摸牌堆
// 都用这个组件。纯展示：aria-hidden，不参与无障碍树。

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
      {/* 虚线内框：与卡面的背面画法一致（白 45% 虚线） */}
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
      {/* 中间的 UNO 椭圆标：白底椭圆 + 斜置的红字 */}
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
