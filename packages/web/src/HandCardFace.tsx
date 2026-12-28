import type { Card } from "@uno/client-core";
import { ColorShape, ReverseGlyph, SkipGlyph, WildMark } from "./CardFace";
import styles from "./HandCardFace.module.css";

// 手牌尺寸的牌面（ticket #30，照一次性原型分支的 HandCardFace 重写）：
//   - 左上角一条竖直的信息栏（宽约为牌宽的 21%），从上到下是「形状标记」「数字或
//     符号」；下缘伸出屏幕看不见，不放右下角标；
//   - 牌心只放一个大号的数字或符号，不带形状小标和「跳过 / 反转」中文名——
//     每张牌只露出左边一截，牌心内容要在这一段里放得下、下缘出屏后也完整留在牌桌上。
// 牌心内容在「露出的一段」里水平居中：水平位置由 HandRow 按扇形几何下发
// --uno-hand-center-x（不重叠时 50%，重叠时露出段的中点，见 handFan.ts）。
// 与弃牌堆等处的 <CardFace>（issue #18）的差别只有手牌这一档：万能牌和 +4 的
// 四色标留在信息栏和牌身；无障碍名称沿用 cardFaceLabel，由外层的手牌按钮朗读，
// 牌面内容整体对读屏隐藏。
// 外观沿用产品牌面：同样的底色、白边、圆角，牌内尺寸一律用 em
// （基准 font-size = 牌宽 × 0.18）。可出 = 白描边（抬起与发光由外层做）；
// 不可出 = 压暗到仍能看清。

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

// 牌心内容：只放大的数字或符号（万能 +4 的四色标记在信息栏里，牌心放 +4）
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
      aria-hidden="true"
      className={[
        styles.card,
        isWild ? styles.wild : COLOR_CLASSES[card.color],
        STATE_CLASSES[state],
      ]
        .filter(Boolean)
        .join(" ")}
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
