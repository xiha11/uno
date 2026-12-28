import type { CSSProperties } from "react";
import type { MatchView } from "@uno/client-core";
import CardBack from "./CardBack";
import CardFace from "./CardFace";
import DirectionRing from "./DirectionRing";
import { COLOR_NAMES } from "./cardFaceLabel";
import { discardScatter } from "./discardScatter";
import type { DealInDirection } from "./matchAnimations";
import type { TableLayout } from "./tableLayout";
import styles from "./CenterTable.module.css";

// 中央区（issue #25 / ticket #29）：方向环 + 弃牌堆 + 摸牌堆，位置和大小由
// tableLayout 算出（layout 由父级传入），照原型变体 A 重做样子：
// 方向环铺满 layout.ring（外径 = ring 宽、线粗 = ringStroke），颜色 = 当前颜色
// （还没选色时中性色），箭头指出牌方向，方向名称给读屏（装饰 SVG 隐藏）；
// 弃牌堆画最近打出的 5 张（视图 recentDiscards，服务端已按 RECENT_DISCARDS_MAX
// 截断、末尾是顶张；升级前的旧缓存快照没有这个字段，退回只画顶张），水平居中
// 在环心上，每张的偏转由牌 id 算出（discardScatter，刷新、重连后不变），顶张
// 沿用出牌滑入动画（换 key 重播）；摸牌堆是按钮（canDraw 且已连接时可点，
// 点了摸一张牌），3–4 张错位牌背叠出厚度 + 剩余张数 + 当前颜色文字，轮到我且
// 没有能打出的牌时上方显示「点击摸牌」和向下的橙色箭头（上下轻跳）。
// 出牌滑入与方向翻转的动画状态（playedEpoch / playedFrom / flipEpoch，见
// useMatchAnimations）由父级传入，这里只管渲染：played 每来一次换 key 重播、
// 从出牌者座位的边滑入；direction_reversed 让环翻转一次（同样换 key 重播）。
// 摸牌堆中心坐标在 layout.drawPile 里，摸牌飞入动画（#30）从同一处取起点。

/** 牌背堆每张的错位距离（px）：叠出厚度（照原型 CardBackStack） */
const PILE_STACK_OFFSET = 3;

/** 紧凑视口（小横屏、手机横屏）：「点击摸牌」提示横排省高度（照原型） */
const COMPACT_MAX_HEIGHT = 720;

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
  /** 轮到我、等待出牌阶段且已连接：摸牌堆可点，点了提交 draw */
  canDraw: boolean;
  /** 轮到我且手里没有能打出的牌：摸牌堆上方显示「点击摸牌」 */
  showDrawHint: boolean;
  /** 点摸牌堆摸一张牌（父级清本地提示后提交 draw） */
  onDraw: () => void;
}

export default function CenterTable({
  match,
  layout,
  playedEpoch,
  playedFrom,
  flipEpoch,
  canDraw,
  showDrawHint,
  onDraw,
}: CenterTableProps) {
  // 当前颜色是 null 表示有人在选颜色（万能牌/+4 已打出、颜色未定），环和
  // 文字都用中性色、文字显示「待选择」
  const currentColor = match.currentColor;
  const { ring, drawPile, metrics } = layout;
  // 环线粗细换算成 viewBox 单位（viewBox 100 = 环外径）
  const ringStrokeUnits = (metrics.ringStroke * 100) / metrics.ringSize;
  // 弃牌堆：最近打出的牌，末尾是顶张；旧缓存快照没有这份字段时退回只画顶张
  const discards = match.recentDiscards ?? [match.discardTop];
  // 摸牌堆牌背张数：叠出厚度的意思，剩余越少越薄（3–4 张，照原型取法）
  const stackCount = Math.min(
    4,
    Math.max(1, Math.ceil(match.drawPileCount / 10)),
  );
  const stackExtra = (stackCount - 1) * PILE_STACK_OFFSET;
  const colorText =
    currentColor === null ? "待选择" : COLOR_NAMES[currentColor];
  const compact = metrics.height < COMPACT_MAX_HEIGHT;
  return (
    <>
      {/* 方向环的外接框（= layout.ring）：环 SVG 铺满框（装饰，读屏读外层的
          方向名称），direction_reversed 换 key 重挂载重播翻转动画；弃牌堆
          居中盖在环心上，内沿与环保持间隙（环外径由布局定，见 tableLayout） */}
      <div
        className={styles.ringBox}
        style={{
          left: ring.left,
          top: ring.top,
          width: ring.width,
          height: ring.height,
        }}
      >
        <div
          key={flipEpoch}
          className={styles.ringFlip}
          role="img"
          aria-label={`出牌方向：${match.direction === "forward" ? "正向" : "反向"}`}
        >
          <DirectionRing
            color={currentColor}
            direction={match.direction}
            strokeWidth={ringStrokeUnits}
            className={styles.ringSvg}
          />
        </div>
        {discards.map((card, index) => {
          // 偏转由牌 id 哈希算出、固定不变；幅度上限 = 本视口的布局值
          const scatter = discardScatter(
            card.id,
            metrics.scatterDeg,
            metrics.scatterShift,
          );
          const isTop = index === discards.length - 1;
          return (
            <div
              key={card.id}
              className={styles.discardCard}
              style={{
                transform: `translate(-50%, -50%) rotate(${scatter.rotateDeg}deg) translate(${scatter.dx}px, ${scatter.dy}px)`,
              }}
            >
              {/* 顶张沿用出牌到位的滑入动画：played 每来一次换 key 重播 */}
              {isTop ? (
                <div
                  key={playedEpoch}
                  className={[
                    styles.playedCard,
                    playedEpoch > 0
                      ? styles[`playedCardFrom_${playedFrom}`]
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  <CardFace
                    card={card}
                    size="discard"
                    chosenColor={currentColor ?? undefined}
                  />
                </div>
              ) : (
                <CardFace card={card} size="discard" />
              )}
            </div>
          );
        })}
      </div>
      {/* 摸牌堆区域（= layout.drawPile）：「点击摸牌」提示 + 牌背堆按钮 +
          剩余张数 + 当前颜色，纵向居中排；牌背宽覆盖成摸牌堆自己的 */}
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
        <div className={styles.pileGroup}>
          {showDrawHint && (
            <div
              className={[styles.drawHint, compact ? styles.drawHintRow : ""]
                .filter(Boolean)
                .join(" ")}
              style={{ bottom: `calc(100% + ${metrics.hintGap}px)` }}
            >
              点击摸牌
              <svg
                className={styles.hintArrow}
                viewBox="0 0 24 24"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M12 3v14M6 11l6 7 6-7"
                  stroke="currentColor"
                  strokeWidth="3"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          )}
          {/* 摸牌堆按钮：轮到我、等待出牌阶段且已连接时可点（点了提交 draw）；
              剩余张数与当前颜色进无障碍名称（可见文本对读屏重复则省略） */}
          <button
            type="button"
            className={styles.drawPileButton}
            disabled={!canDraw}
            aria-label={`摸牌堆，剩余 ${match.drawPileCount} 张，当前颜色：${colorText}`}
            onClick={onDraw}
          >
            <span
              className={styles.pileStack}
              aria-hidden="true"
              style={{
                width: metrics.pileBackW + stackExtra,
                height: metrics.pileBackH + stackExtra,
              }}
            >
              {Array.from({ length: stackCount }, (_, index) => (
                <CardBack
                  key={index}
                  className={styles.pileStackBack}
                  style={{
                    left: (stackCount - 1 - index) * PILE_STACK_OFFSET,
                    top: (stackCount - 1 - index) * PILE_STACK_OFFSET,
                  }}
                />
              ))}
            </span>
            <span className={styles.pileText}>
              剩余 {match.drawPileCount} 张
            </span>
            {/* 当前颜色文字与环同色（同一组 --uno-card-* 变量）；待选择时中性色 */}
            <span
              className={[
                styles.pileText,
                currentColor === null
                  ? ""
                  : styles[`pileColor_${currentColor}`],
              ]
                .filter(Boolean)
                .join(" ")}
            >
              当前颜色：{colorText}
            </span>
          </button>
        </div>
        {/* 被迫摸牌（+2/+4 结算中），所有人可见；操作区的「摸 N 张」按钮只在
            轮到我回应时出现，这里是给全桌的进度提示，两者不互替 */}
        {match.pendingDraw !== undefined && (
          <p className={styles.pendingDrawText}>
            待摸 <strong>{match.pendingDraw.count}</strong> 张
          </p>
        )}
      </div>
    </>
  );
}
