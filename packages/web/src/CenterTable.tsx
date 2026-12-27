import type { MatchView } from "@uno/client-core";
import CardFace, { ColorShape } from "./CardFace";
import DirectionArrow from "./DirectionArrow";
import { COLOR_NAMES } from "./cardFaceLabel";
import type { DealInDirection } from "./matchAnimations";
import styles from "./MatchTable.module.css";

// 中央信息区（MatchTable 拆分第二段）：摸牌堆、弃牌堆、当前颜色、方向箭头、
// 待摸张数。出牌滑入与方向翻转的动画状态（playedEpoch / playedFrom /
// flipEpoch，见 useMatchAnimations）由父级传入，这里只管渲染：
// played 每来一次换 key 重挂载重播、从出牌者的方向滑入；
// direction_reversed 让箭头翻转一次（同样换 key 重播）。

interface CenterTableProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 出牌动画的纪元数（played 事件每来一次加一）：换 key 重播 */
  playedEpoch: number;
  /** 最近一次出牌者坐的方位：新顶牌滑入的来向 */
  playedFrom: DealInDirection;
  /** 方向翻转动画的纪元数（direction_reversed 每来一次加一）：换 key 重播 */
  flipEpoch: number;
}

export default function CenterTable({
  match,
  playedEpoch,
  playedFrom,
  flipEpoch,
}: CenterTableProps) {
  // 当前颜色是 null 表示有人在选颜色（万能牌/+4 已打出、颜色未定），界面显示「待选择」
  const currentColor = match.currentColor;
  return (
    <div className={styles.center}>
      <div className={styles.pile}>
        {/* 出牌到位动画的包装层：played 事件每来一次换一次 key 重挂载重播，
            从出牌者的方向滑入（方向 class 只有四种，见样式 playedCardFrom_*） */}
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
        <p className={styles.pileLabel}>弃牌堆</p>
      </div>
      <div className={styles.pile}>
        <div className={styles.drawPileBack} aria-hidden="true" />
        <p className={styles.pileLabel}>
          摸牌堆 <strong>{match.drawPileCount}</strong> 张
        </p>
      </div>
      <div className={styles.centerInfo}>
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
        <DirectionArrow
          key={flipEpoch}
          forward={match.direction === "forward"}
          flip={flipEpoch > 0}
        />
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
    </div>
  );
}
