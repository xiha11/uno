import type { Card, Color } from "@uno/client-core";

// 卡面的无障碍标签（读屏朗读用）：简体中文，用词按 GLOSSARY.md 的「牌」一节。
// 只有万能牌和 +4 能带当前颜色；有颜色的牌忽略 chosenColor。

const COLOR_LABELS: Record<Color, string> = {
  red: "红色",
  yellow: "黄色",
  green: "绿色",
  blue: "蓝色",
};

const CURRENT_COLOR_SUFFIX = "（当前颜色：";

/** 一张卡面的无障碍标签，例如「红色 5」「蓝色 跳过」「+4（当前颜色：绿色）」 */
export function cardFaceLabel(card: Card, chosenColor?: Color): string {
  switch (card.kind) {
    case "number":
      return `${COLOR_LABELS[card.color]} ${card.value}`;
    case "skip":
      return `${COLOR_LABELS[card.color]} 跳过`;
    case "reverse":
      return `${COLOR_LABELS[card.color]} 反转`;
    case "draw_two":
      return `${COLOR_LABELS[card.color]} +2`;
    case "wild": {
      const base = "万能牌";
      return chosenColor === undefined
        ? base
        : `${base}${CURRENT_COLOR_SUFFIX}${COLOR_LABELS[chosenColor]}）`;
    }
    case "wild_draw_four": {
      const base = "+4";
      return chosenColor === undefined
        ? base
        : `${base}${CURRENT_COLOR_SUFFIX}${COLOR_LABELS[chosenColor]}）`;
    }
  }
}
