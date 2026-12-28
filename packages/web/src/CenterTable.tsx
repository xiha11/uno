import type { CSSProperties } from "react";
import type { MatchView } from "@uno/client-core";
import CardBack from "./CardBack";
import CardFace, { ColorShape } from "./CardFace";
import DirectionArrow from "./DirectionArrow";
import { COLOR_NAMES } from "./cardFaceLabel";
import type { DealInDirection } from "./matchAnimations";
import type { TableLayout } from "./tableLayout";
import styles from "./CenterTable.module.css";

// 中央区（issue #25 横屏牌桌骨架）：方向环的外接框 + 摸牌堆区域，位置和
// 大小由 tableLayout 算出（layout 由父级传入），内容沿用旧版：
// 方向环外接框里放现有的 DirectionArrow（#29 换成方向环），弃牌堆顶张
// 居中在环心上（牌宽 = metrics.discardW，经 --uno-card-width-discard 下发）；
// 摸牌堆区域放静态牌背（CardBack 组件）+ 剩余张数 + 当前颜色 + 出牌方向
// 文字 + 待摸张数。
// 出牌滑入与方向翻转的动画状态（playedEpoch / playedFrom / flipEpoch，见
// useMatchAnimations）由父级传入，这里只管渲染：played 每来一次换 key
// 重挂载重播、从出牌者座位的边滑入；direction_reversed 让箭头翻转一次
// （同样换 key 重播）。

interface CenterTableProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 牌桌布局（MatchTable 量框后算出）：环的外接框、摸牌堆区域与尺寸数值 */
  layout: TableLayout;
  /** 出牌动画的纪元数（played 事件每来一次加一）：换 key 重播 */
  playedEpoch: number;
  /** 最近一次出牌者座位的边：新顶牌滑入的来向 */
  playedFrom: DealInDirection;
  /** 方向翻转动画的纪元数（direction_reversed 每来一次加一）：换 key 重播 */
  flipEpoch: number;
}

export default function CenterTable({
  match,
  layout,
  playedEpoch,
  playedFrom,
  flipEpoch,
}: CenterTableProps) {
  // 当前颜色是 null 表示有人在选颜色（万能牌/+4 已打出、颜色未定），界面显示「待选择」
  const currentColor = match.currentColor;
  const { ring, drawPile, metrics } = layout;
  return (
    <>
      {/* 方向环的外接框（= layout.ring）：现有箭头先放进来铺满框，弃牌顶张
          居中盖在环心上（#29 把箭头换成方向环） */}
      <div
        className={styles.ringBox}
        style={{
          left: ring.left,
          top: ring.top,
          width: ring.width,
          height: ring.height,
        }}
      >
        <DirectionArrow
          key={flipEpoch}
          forward={match.direction === "forward"}
          flip={flipEpoch > 0}
        />
        {/* 出牌到位动画的包装层：played 事件每来一次换一次 key 重挂载重播，
            从出牌者座位的边滑入（方向 class 只有四种，见样式 playedCardFrom_*） */}
        <div
          className={styles.discardCard}
          style={{ width: metrics.discardW, height: metrics.discardH }}
        >
          <div
            key={playedEpoch}
            className={[
              styles.playedCard,
              playedEpoch > 0 ? styles[`playedCardFrom_${playedFrom}`] : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <CardFace
              card={match.discardTop}
              size="discard"
              chosenColor={currentColor ?? undefined}
            />
          </div>
        </div>
      </div>
      {/* 摸牌堆区域（= layout.drawPile）：静态牌背 + 剩余张数 + 当前颜色 +
          出牌方向 + 待摸张数（#29 重排：摸牌堆变按钮、色块去掉、「点击摸牌」提示） */}
      <div
        className={styles.drawPileZone}
        style={
          {
            left: drawPile.left,
            top: drawPile.top,
            width: drawPile.width,
            height: drawPile.height,
            // 摸牌堆的牌背宽（CardBack 吃 --uno-back-width）：覆盖牌桌根下发的对手牌背宽
            "--uno-back-width": `${metrics.pileBackW}px`,
          } as CSSProperties
        }
      >
        <div className={styles.drawPileStack}>
          <CardBack />
          <p className={styles.pileLabel}>
            摸牌堆 <strong>{match.drawPileCount}</strong> 张
          </p>
        </div>
        {currentColor === null ? (
          <p className={styles.infoText}>当前颜色：待选择</p>
        ) : (
          <>
            <div
              className={[
                styles.currentColor,
                styles[`currentColor_${currentColor}`],
              ].join(" ")}
            >
              <ColorShape color={currentColor} />
            </div>
            <p className={styles.infoText}>
              当前颜色：{COLOR_NAMES[currentColor]}
            </p>
          </>
        )}
        <p className={styles.infoText}>
          出牌方向：
          {match.direction === "forward" ? "正向" : "反向"}
        </p>
        {/* 被迫摸牌（+2/+4 结算中），所有人可见；与座位牌上的徽章一致 */}
        {match.pendingDraw !== undefined && (
          <p className={styles.pendingDrawText}>
            待摸 <strong>{match.pendingDraw.count}</strong> 张
          </p>
        )}
      </div>
    </>
  );
}
