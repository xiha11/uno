// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 操作区浮层：一行阶段按钮（没给 onClick 的就是占位，点了没反应）+ 一行提示文字。
// 组件本身不定位，各变体把它浮在手牌上方居中（z-index 要高过手牌）。
import styles from "./ActionOverlay.module.css";

export interface ActionOverlayButton {
  key: string;
  label: string;
  primary?: boolean;
  onClick?: () => void;
}

export interface ActionOverlayProps {
  /** 本地提示（还没轮到你 / 这张牌现在不能出）；undefined 时占位透明 */
  hint?: string;
  buttons?: ReadonlyArray<ActionOverlayButton>;
  className?: string;
}

export default function ActionOverlay({
  hint,
  buttons = [],
  className,
}: ActionOverlayProps) {
  return (
    <div className={[styles.root, className ?? ""].filter(Boolean).join(" ")}>
      {buttons.length > 0 && (
        <div className={styles.row}>
          {buttons.map((button) => (
            <button
              key={button.key}
              type="button"
              className={
                button.primary
                  ? `${styles.button} ${styles.primary}`
                  : styles.button
              }
              onClick={button.onClick}
            >
              {button.label}
            </button>
          ))}
        </div>
      )}
      <p
        className={
          hint === undefined
            ? `${styles.hint} ${styles.hintEmpty}`
            : styles.hint
        }
        aria-live="polite"
      >
        {hint}
      </p>
    </div>
  );
}
