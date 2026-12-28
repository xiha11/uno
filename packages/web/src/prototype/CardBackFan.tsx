// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 两种牌背组合，给各变体的座位牌与摸牌堆用：
//   CardBackFan   牌背叠：张数 = 手牌数，横向散开，张数多时自动压紧只露边
//   CardBackStack 牌背堆：几张牌背错位叠出厚度（摸牌堆）
import type { CSSProperties } from "react";
import CardBack from "./CardBack";
import styles from "./CardBack.module.css";

export interface CardBackFanProps {
  count: number;
  className?: string;
}

export function CardBackFan({ count, className }: CardBackFanProps) {
  const n = Math.max(0, Math.min(60, Math.round(count)));
  return (
    <span
      className={[styles.fan, className ?? ""].filter(Boolean).join(" ")}
      aria-hidden="true"
    >
      {Array.from({ length: n }, (_, index) => {
        const t = n > 1 ? index / (n - 1) : 0.5;
        const jitter = n > 1 ? ((index * 37) % 7) - 3 : 0;
        const style: CSSProperties = {
          left: `${8 + t * 84}%`,
          transform: `translateX(-50%) rotate(${-12 + 24 * t + jitter}deg)`,
        };
        return (
          <CardBack key={index} className={styles.fanBack} style={style} />
        );
      })}
    </span>
  );
}

export interface CardBackStackProps {
  count?: number;
  className?: string;
}

const STACK_OFFSET = 3;

export function CardBackStack({ count = 4, className }: CardBackStackProps) {
  const n = Math.max(1, count);
  const extra = (n - 1) * STACK_OFFSET;
  const style: CSSProperties = {
    width: `calc(var(--proto-back-width, 24px) + ${extra}px)`,
    height: `calc(var(--proto-back-width, 24px) * 1.5 + ${extra}px)`,
  };
  return (
    <span
      className={[styles.stack, className ?? ""].filter(Boolean).join(" ")}
      style={style}
      aria-hidden="true"
    >
      {Array.from({ length: n }, (_, index) => (
        <CardBack
          key={index}
          className={styles.stackBack}
          style={{
            left: (n - 1 - index) * STACK_OFFSET,
            top: (n - 1 - index) * STACK_OFFSET,
          }}
        />
      ))}
    </span>
  );
}
