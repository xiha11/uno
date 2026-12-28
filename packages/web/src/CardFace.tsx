import type { Card, Color } from "@uno/client-core";
import { cardFaceLabel } from "./cardFaceLabel";
import styles from "./CardFace.module.css";

// 卡面组件（issue #18）：自绘的正式牌面，覆盖全部牌型。
// 四种颜色各配一个固定形状标记（红=三角、黄=圆、绿=方、蓝=五角星），
// 灰度下只凭形状即可区分颜色（规格 #2 第 95 条）。图形全部内联 SVG，不依赖系统符号字体。
// 牌桌接入：手牌传 state="playable"（可出）/ "dimmed"（不可出）；
// 弃牌堆顶用 size="discard"；弃牌堆顶是万能牌/+4 时用 chosenColor 传当前颜色（有颜色的牌会忽略它）。

interface CardFaceProps {
  card: Card;
  size?: "hand" | "discard" | "mini";
  state?: "normal" | "playable" | "dimmed";
  chosenColor?: Color;
}

const SIZE_CLASSES = {
  hand: styles.hand,
  discard: styles.discard,
  mini: styles.mini,
} as const;

const COLOR_CLASSES: Record<Color, string> = {
  red: styles.red,
  yellow: styles.yellow,
  green: styles.green,
  blue: styles.blue,
};

const STATE_CLASSES = {
  normal: "",
  playable: styles.playable,
  dimmed: styles.dimmed,
} as const;

const CHOSEN_COLOR_CLASSES: Record<Color, string> = {
  red: styles.chosenRed,
  yellow: styles.chosenYellow,
  green: styles.chosenGreen,
  blue: styles.chosenBlue,
};

// 颜色形状标记：统一用 currentColor 填充，颜色由外层 CSS 控制。
// 导出给选色弹层的颜色按钮复用（issue #10），形状与卡面保持一致；
// 不传 className 时可直接放进由外层样式定位的容器（牌桌的当前颜色标记）。
export function ColorShape({
  color,
  className,
}: {
  color: Color;
  className?: string;
}) {
  switch (color) {
    case "red":
      return (
        <svg
          className={className}
          viewBox="0 0 100 100"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M50 9 L92 85 L8 85 Z" fill="currentColor" />
        </svg>
      );
    case "yellow":
      return (
        <svg
          className={className}
          viewBox="0 0 100 100"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="50" cy="50" r="41" fill="currentColor" />
        </svg>
      );
    case "green":
      return (
        <svg
          className={className}
          viewBox="0 0 100 100"
          aria-hidden="true"
          focusable="false"
        >
          <rect
            x="11"
            y="11"
            width="78"
            height="78"
            rx="10"
            fill="currentColor"
          />
        </svg>
      );
    case "blue":
      return (
        <svg
          className={className}
          viewBox="0 0 100 100"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M50 8 L60 38.2 L91.8 38.4 L66.2 57.3 L75.9 87.6 L50 69 L24.1 87.6 L33.8 57.3 L8.2 38.4 L40 38.2 Z"
            fill="currentColor"
          />
        </svg>
      );
  }
}

// 跳过符号：圆环加斜线（⊘ 的画法，不依赖系统符号字体）。
// 导出给手牌档的新牌面（HandCardFace，ticket #30）复用，形状与卡面保持一致。
export function SkipGlyph({ className }: { className: string }) {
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

// 反转符号：上下两条反向箭头（⇄ 的画法）。导出给 HandCardFace 复用。
export function ReverseGlyph({ className }: { className: string }) {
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

// 万能牌的四色标记：四色块按固定顺序（红黄 / 绿蓝）排列。
// 导出给 HandCardFace 复用。
export function WildMark({ className }: { className: string }) {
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

// 牌面左上角的角标（issue #19 桌面布局整理）：手牌重叠后每张只露出左边一截，
// 角标让不完整露出的牌也能认出牌面——有颜色的牌 = 形状 + 数字/文字（或符号小图），
// 万能牌 = 四色标记，+4 = 「+4」文字。属于 aria-hidden 的牌面内容，读屏仍走 aria-label。
function CornerMark({ card }: { card: Card }) {
  switch (card.kind) {
    case "number":
      return (
        <>
          <ColorShape color={card.color} className={styles.cornerShape} />
          <span className={styles.cornerText}>{card.value}</span>
        </>
      );
    case "skip":
      return (
        <>
          <ColorShape color={card.color} className={styles.cornerShape} />
          <SkipGlyph className={styles.cornerGlyph} />
        </>
      );
    case "reverse":
      return (
        <>
          <ColorShape color={card.color} className={styles.cornerShape} />
          <ReverseGlyph className={styles.cornerGlyph} />
        </>
      );
    case "draw_two":
      return (
        <>
          <ColorShape color={card.color} className={styles.cornerShape} />
          <span className={styles.cornerText}>+2</span>
        </>
      );
    case "wild":
      return <WildMark className={styles.cornerWildMark} />;
    case "wild_draw_four":
      return <span className={styles.cornerText}>+4</span>;
  }
}

function FaceContent({ card }: { card: Card }) {
  switch (card.kind) {
    case "number":
      return <span className={styles.bigText}>{card.value}</span>;
    case "skip":
      return (
        <>
          <SkipGlyph className={styles.glyph} />
          <span className={styles.actionText}>跳过</span>
        </>
      );
    case "reverse":
      return (
        <>
          <ReverseGlyph className={styles.glyph} />
          <span className={styles.actionText}>反转</span>
        </>
      );
    case "draw_two":
      return <span className={styles.bigText}>+2</span>;
    case "wild":
      return <WildMark className={styles.wildMark} />;
    case "wild_draw_four":
      return (
        <>
          <WildMark className={styles.wildMark} />
          <span className={styles.wildText}>+4</span>
        </>
      );
  }
}

export default function CardFace({
  card,
  size = "hand",
  state = "normal",
  chosenColor,
}: CardFaceProps) {
  const isWild = card.kind === "wild" || card.kind === "wild_draw_four";
  // 当前颜色只对万能牌和 +4 生效；有颜色的牌忽略 chosenColor
  const shownColor = isWild ? chosenColor : undefined;
  return (
    <div
      role="img"
      aria-label={cardFaceLabel(card, shownColor)}
      className={[
        styles.card,
        SIZE_CLASSES[size],
        isWild ? styles.wild : COLOR_CLASSES[card.color],
        STATE_CLASSES[state],
        shownColor === undefined ? "" : CHOSEN_COLOR_CLASSES[shownColor],
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* 牌面内容整体对读屏隐藏，避免和 aria-label 重复朗读 */}
      <div className={styles.face} aria-hidden="true">
        {/* 左上角角标（形状 + 数字/符号；万能牌是四色标记、+4 是文字），
            手牌重叠时靠它认牌；中央内容旁的第二枚形状标记照旧 */}
        <div className={styles.cornerMark}>
          <CornerMark card={card} />
        </div>
        <div className={styles.center}>
          {!isWild && (
            <ColorShape color={card.color} className={styles.centerShape} />
          )}
          <FaceContent card={card} />
        </div>
        {shownColor !== undefined && (
          <div className={styles.chosenMark}>
            <span className={styles.chosenBadge}>
              <ColorShape color={shownColor} className={styles.chosenShape} />
            </span>
            <span>当前颜色</span>
          </div>
        )}
      </div>
    </div>
  );
}
