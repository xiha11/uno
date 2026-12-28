import styles from "./CenterTable.module.css";

// 出牌方向箭头：forward 的弧沿屏幕绕行方向画（sweep=1），backward 相反（sweep=0），
// 两条弧绕行方向相反、箭头落点分别在左、右侧，配合文字可辨。
// flip：方向刚反转时绕竖轴翻转一次（direction_reversed 事件触发；调用处以
// key 控制重播，动画只播一次、结束停在原位，见样式 directionArrowFlip）。
export default function DirectionArrow({
  forward,
  flip,
}: {
  forward: boolean;
  flip?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      className={
        flip
          ? `${styles.directionArrow} ${styles.directionArrowFlip}`
          : styles.directionArrow
      }
      aria-hidden="true"
      focusable="false"
    >
      {forward ? (
        <>
          {/* 顶 → 右 → 底 → 左，缺右上 90°，箭头指向行进切线（向上） */}
          <path
            d="M 50 10 A 40 40 0 1 1 10 50"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
          />
          <path d="M 4 62 L 10 36 L 22 56 Z" fill="currentColor" />
        </>
      ) : (
        <>
          {/* 顶 → 左 → 底 → 右，缺右上 90°，箭头落点在右侧 */}
          <path
            d="M 50 10 A 40 40 0 1 0 90 50"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
          />
          <path d="M 78 56 L 90 36 L 96 62 Z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
