// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 四色选色弹层：遮罩盖住牌桌，面板居中盖在弃牌堆上（位置吃 --proto-pile-x / --proto-pile-y，
// 各变体在根上设成弃牌堆中心；没设时落在牌桌中央）。点遮罩取消，牌回到手牌。
import type { Color } from "@uno/client-core";
import { ColorShape } from "../CardFace";
import { COLOR_NAMES } from "../cardFaceLabel";
import styles from "./ColorPick.module.css";

export interface ColorPickProps {
  onPick: (color: Color) => void;
  onCancel: () => void;
}

const CHOICES: ReadonlyArray<Color> = ["red", "yellow", "green", "blue"];

export default function ColorPick({ onPick, onCancel }: ColorPickProps) {
  return (
    <>
      <div className={styles.backdrop} onClick={onCancel} />
      <div className={styles.panel} role="dialog" aria-label="选择当前颜色">
        <p className={styles.title}>选择颜色</p>
        <div className={styles.row}>
          {CHOICES.map((color) => (
            <button
              key={color}
              type="button"
              className={`${styles.button} ${styles[`button_${color}`]}`}
              aria-label={`选择${COLOR_NAMES[color]}`}
              onClick={() => onPick(color)}
            >
              <ColorShape color={color} className={styles.shape} />
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
