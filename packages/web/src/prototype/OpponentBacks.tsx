// 原型（一次性代码，不进 main）：变体 A 专用的对手牌背扇（朝向与几何见 opponentFan.ts）。
// 作为座位块（SeatBlock）的子元素放在块的内侧、块的后面（z-index: -1）：
//   顶部座位：扇形水平居中，根部塞到块下沿后面 overlap 像素，向下（桌心）展开，牌身倒置
//   左边座位：扇形纵向居中，根部塞到块右沿后面，向右展开，牌顶朝右
//   右边座位：扇形纵向居中，根部塞到块左沿后面，向左展开，牌顶朝左
// 单张牌背复用 CardBack（宽度吃 --proto-back-width）。
import type { CSSProperties } from "react";
import CardBack from "./CardBack";
import {
  computeOpponentFan,
  SIDE_ROTATION,
  type BackSide,
} from "./opponentFan";
import styles from "./OpponentBacks.module.css";

export interface OpponentBacksProps {
  count: number;
  side: BackSide;
  /** 单张牌背宽（px） */
  backWidth: number;
  /** 根部塞到座位块后面的深度（px） */
  overlap: number;
}

export default function OpponentBacks({
  count,
  side,
  backWidth,
  overlap,
}: OpponentBacksProps) {
  const fan = computeOpponentFan(count, backWidth);
  if (fan.cards.length === 0) {
    return null;
  }
  const half = fan.size / 2;
  // 正方形靠块内侧的那条边 = 根部那条线，塞到块后面 overlap 像素
  const tuck = `calc(100% - ${overlap}px)`;
  const center = `calc(50% - ${half}px)`;
  const place = (
    side === "top"
      ? { left: center, top: tuck }
      : side === "left"
        ? { left: tuck, top: center }
        : { right: tuck, top: center }
  ) as CSSProperties;
  const wrapStyle = {
    ...place,
    width: fan.size,
    height: fan.size,
    transform: `rotate(${SIDE_ROTATION[side]}deg)`,
    "--proto-back-width": `${backWidth}px`,
  } as CSSProperties;
  return (
    <span
      className={styles.wrap}
      style={wrapStyle}
      data-a="backs"
      data-a-side={side}
      aria-hidden="true"
    >
      {fan.cards.map((card, index) => (
        <CardBack
          key={index}
          className={styles.back}
          style={{
            left: card.left,
            top: card.top,
            transform: `rotate(${card.rotateDeg}deg) translateY(-${fan.radius}px)`,
          }}
        />
      ))}
    </span>
  );
}
