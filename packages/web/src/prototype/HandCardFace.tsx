// 原型（一次性代码，不进 main）：变体 A 专用的手牌牌面。
// 外观与产品 <CardFace size="hand"> 一致：同样的底色、白边、圆角，牌内尺寸一律用 em
// （基准 font-size = 牌宽 × 0.18）。差别在：
//   - 左上角一条竖直的信息栏（宽约牌宽的 30%），从上到下是「形状标记」「数字或符号」，
//     顺序与产品的「▲3」一致；下缘出屏看不见，右下角不放东西；
//   - 中央只放大的数字或符号（约占牌宽 45%），不带形状小标和「跳过 / 反转」字样——
//     每张牌只露出左边 60%–67%，中央内容要在这一段里放得下、下缘出屏后也完整留在牌桌上。
// 牌心内容在「露出的一段」里水平居中（VariantA 下发 --proto-expose = 露出比例），在牌高 50% 处竖直居中。
// 不改产品 CardFace.tsx：形状标记复用产品里的 ColorShape，其余三个符号照抄一份。
import type { Card } from "@uno/client-core";
import { ColorShape } from "../CardFace";
import styles from "./HandCardFace.module.css";

interface HandCardFaceProps {
  card: Card;
  /** playable：可出，白色描边（抬起与发光由外层做）；dimmed：不可出，压暗 */
  state?: "normal" | "playable" | "dimmed";
}

const COLOR_CLASSES = {
  red: styles.red,
  yellow: styles.yellow,
  green: styles.green,
  blue: styles.blue,
} as const;

const STATE_CLASSES = {
  normal: "",
  playable: styles.playable,
  dimmed: styles.dimmed,
} as const;

// 跳过符号：圆环加斜线（与产品一致）
function SkipGlyph({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="50"
        cy="50"
        r="38"
        fill="none"
        stroke="currentColor"
        strokeWidth="13"
      />
      <line
        x1="23"
        y1="77"
        x2="77"
        y2="23"
        stroke="currentColor"
        strokeWidth="13"
      />
    </svg>
  );
}

// 反转符号：上下两条反向箭头（与产品一致）
function ReverseGlyph({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M14 26 H68 V18 L90 33 L68 48 V40 H14 Z" fill="currentColor" />
      <path d="M86 60 H32 V52 L10 67 L32 82 V74 H86 Z" fill="currentColor" />
    </svg>
  );
}

// 万能牌的四色标记：四色块按固定顺序（红黄 / 绿蓝）排列（与产品一致）
function WildMark({ className }: { className: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
    >
      <rect
        x="7"
        y="7"
        width="41"
        height="41"
        rx="9"
        fill="var(--uno-card-red)"
      />
      <rect
        x="52"
        y="7"
        width="41"
        height="41"
        rx="9"
        fill="var(--uno-card-yellow)"
      />
      <rect
        x="7"
        y="52"
        width="41"
        height="41"
        rx="9"
        fill="var(--uno-card-green)"
      />
      <rect
        x="52"
        y="52"
        width="41"
        height="41"
        rx="9"
        fill="var(--uno-card-blue)"
      />
    </svg>
  );
}

// 信息栏上半：形状标记（万能牌 / +4 是四色标记）
function StripMark({ card }: { card: Card }) {
  if (card.kind === "wild" || card.kind === "wild_draw_four") {
    return <WildMark className={styles.stripWild} />;
  }
  return <ColorShape color={card.color} className={styles.stripShape} />;
}

// 信息栏下半：数字或符号（万能牌没有，只留四色标记）
function StripValue({ card }: { card: Card }) {
  switch (card.kind) {
    case "number":
      return <span className={styles.stripText}>{card.value}</span>;
    case "skip":
      return <SkipGlyph className={styles.stripGlyph} />;
    case "reverse":
      return <ReverseGlyph className={styles.stripGlyph} />;
    case "draw_two":
      return (
        <span className={`${styles.stripText} ${styles.stripTextSmall}`}>
          +2
        </span>
      );
    case "wild":
      return null;
    case "wild_draw_four":
      return (
        <span className={`${styles.stripText} ${styles.stripTextSmall}`}>
          +4
        </span>
      );
  }
}

// 中央内容：只放大的数字或符号（万能 +4 的四色标记在信息栏里，中央放 +4）
function FaceContent({ card }: { card: Card }) {
  switch (card.kind) {
    case "number":
      return <span className={styles.bigText}>{card.value}</span>;
    case "skip":
      return <SkipGlyph className={styles.glyph} />;
    case "reverse":
      return <ReverseGlyph className={styles.glyph} />;
    case "draw_two":
      return (
        <span className={`${styles.bigText} ${styles.bigTextPair}`}>+2</span>
      );
    case "wild":
      return <WildMark className={styles.glyph} />;
    case "wild_draw_four":
      return (
        <span className={`${styles.bigText} ${styles.bigTextPair}`}>+4</span>
      );
  }
}

export default function HandCardFace({
  card,
  state = "normal",
}: HandCardFaceProps) {
  const isWild = card.kind === "wild" || card.kind === "wild_draw_four";
  return (
    <div
      className={[
        styles.card,
        isWild ? styles.wild : COLOR_CLASSES[card.color],
        STATE_CLASSES[state],
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
    >
      <div className={styles.strip}>
        <StripMark card={card} />
        <StripValue card={card} />
      </div>
      <div className={styles.face}>
        <div className={styles.center}>
          <FaceContent card={card} />
        </div>
      </div>
    </div>
  );
}
