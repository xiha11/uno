import type { CSSProperties } from "react";
import type { MatchView } from "@uno/client-core";
import { cardFaceLabel } from "./cardFaceLabel";
import HandCardFace from "./HandCardFace";
import { computeHandFan, GLYPH_RATIO } from "./handFan";
import type { HandFanLayout } from "./handFan";
import type { HandCardState } from "./matchControls";
import type { TableLayout } from "./tableLayout";
import type { DrawnFly, LeavingCard } from "./useMatchAnimations";
import styles from "./HandRow.module.css";

// 我的手牌：一道弧形的大扇形（ticket #30，照一次性原型分支的 VariantA 重写）。
// 摆位全部由 handFan.computeHandFan 算出（输入 = tableLayout.metrics 的手牌数值、
// 手牌区域左界、手牌张数、每张是否可出；输出的 left / top 已是容器内坐标）：
// 牌宽固定不缩放，牌盒同位（left/top 相同），每张靠
// transform: rotate(rotateDeg) translateY(-radius) 沿弧线摆开、右边的牌压左边的牌，
// 每张左上角的信息栏始终露出；下缘伸出屏幕 metrics.handCut × 牌高（被牌桌框裁掉）。
// 能出的牌（cardStates = "playable"，判定见 matchControls.handCardStates）沿弧线
// 整体抬起 metrics.handLift 并带发光描边，不能出的留在基线、压暗到仍能看清；
// 抬起和位置变化用 CSS transition 过渡。点牌出牌（onCardClick 见 MatchTable 的
// handleCardClick；响应窗口里能跳的牌也高亮可点）。
// 手牌仍是原生 <button>：Enter 和空格等同点击，读屏名称沿用 cardFaceLabel
// （牌面内容对读屏隐藏，避免重复朗读）。
// disabled：选色 / 选换牌对象弹层出现期间整行禁用（先完成选择才能继续），
// 未连接时也整行禁用（不能跳牌）。
// dealing 时每张牌带发牌飞入动画（按顺序错开延迟，见样式 deal-in）；
// 摸牌飞入：我刚摸了牌（drawnFly，见 useMatchAnimations）时，这一轮新进手牌的
// 牌（一张或多张）各自从摸牌堆中心飞到它在手牌里的位置（fly-in，起点用
// --fly-x/--fly-y 传入）；
// 我出的牌按原位置留一个淡出占位（leavingCard，pointer-events 已关，点不到）。

interface HandRowProps {
  /** 我的对局视图，即房间快照里的 room.match（手牌按 match.hand 的顺序） */
  match: MatchView;
  /** 牌桌布局（MatchTable 量框后算出）：手牌区域矩形与尺寸数值 */
  layout: TableLayout;
  /** 每张牌的显示状态（handCardStates），按牌 id 索引；查不到按 normal */
  cardStates: ReadonlyMap<string, HandCardState>;
  /** 整行禁用：选色 / 选换牌对象弹层出现期间或未连接 */
  disabled: boolean;
  /** 发牌动画播着（match_started 之后 1.2 秒内）：整行带飞入动画类 */
  dealing: boolean;
  /** 我刚出的那张牌：按它原来的位置留一个淡出占位；没有时是 undefined */
  leavingCard: LeavingCard | undefined;
  /** 我刚摸进的牌（摸牌飞入动画）：这一轮新进的牌 id 与纪元数（每摸一次加一）；没有时是 undefined */
  drawnFly: DrawnFly | undefined;
  /** 点手牌：可出的出牌（play / play_drawn / stack），见 MatchTable.handleCardClick */
  onCardClick: (cardId: string) => void;
}

/** 扇形摆位换算成内联样式与 transform（handFan 输出的 left / top 已是容器内坐标） */
function cardPose(fan: HandFanLayout, index: number): CSSProperties {
  const pose = fan.cards[index];
  if (pose === undefined) {
    return {};
  }
  const transform =
    `rotate(${pose.rotateDeg}deg) translateY(-${fan.radius}px)` +
    (pose.lift > 0 ? ` translateY(-${pose.lift}px)` : "");
  return {
    left: pose.left,
    top: pose.top,
    width: fan.cardWidth,
    zIndex: index + 1,
    transform,
  };
}

export default function HandRow({
  match,
  layout,
  cardStates,
  disabled,
  dealing,
  leavingCard,
  drawnFly,
  onCardClick,
}: HandRowProps) {
  const { hand, metrics } = layout;
  // 扇形容器顶边 = 未抬起的牌的顶边（tableLayout 的 handFanTop，即手牌可见区
  // 顶 + 抬起量）：handFan 输出的 left/top/pivotY 都是容器内坐标，以容器的
  // 左上角（hand.left, fanTop）为原点（容器高 = areaHeight，底边伸出牌桌底边
  // handCut × 牌高 + endDrop + 抬起余量 + 1px，超出牌桌底边的部分被牌桌框
  // 裁掉，见 handFan.ts）
  const fanTop = metrics.handFanTop;
  // 扇形几何：牌宽固定、间距 0.64（放不下只压紧）、端牌牌心不出屏（见 handFan.ts）；
  // 可出的牌（等待出摸到的牌阶段 = 刚摸到的那张）沿弧线整体抬起
  const fan = computeHandFan({
    count: match.hand.length,
    left: hand.left,
    metrics,
    playable: match.hand.map((card) => cardStates.get(card.id) === "playable"),
  });
  // 被出的牌原来的位置：出牌前的手牌多一张，按那张数的扇形取它所在位置的摆位
  // （被出的牌必是可出的：出牌时它正抬起）
  const leavingFan =
    leavingCard !== undefined
      ? computeHandFan({
          count: match.hand.length + 1,
          left: hand.left,
          metrics,
          playable: Array.from({ length: match.hand.length + 1 }, () => false),
        })
      : undefined;
  const leavingPose = leavingFan?.cards[leavingCard?.index ?? 0];
  // 摸牌堆中心（牌桌坐标）：摸牌飞入动画的起点
  const pileCx = layout.drawPile.left + layout.drawPile.width / 2;
  const pileCy = layout.drawPile.top + layout.drawPile.height / 2;

  return (
    <div
      className={[styles.handRow, dealing ? styles.handRowDealing : ""]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          left: hand.left,
          top: fanTop,
          width: hand.width,
          // 容器底边在牌桌底边下方 handCut × 牌高 + endDrop + 抬起余量 + 1px，
          // 超出牌桌底边的部分由牌桌框裁掉（见 handFan.ts 与上方 fanTop）
          height: fan.areaHeight,
          // 牌心内容在露出段里的水平位置（占牌宽比例，见 handFan.centerRatio）：
          // 新牌面按它把牌心挤到每张露出的那一段里
          "--uno-hand-center-x": `${fan.centerRatio.toFixed(3)}`,
          // 牌心内容的边长按牌宽换算成 px（= 2.3em，与牌面 .glyph 的 em 取值
          // 相等）：扇形几何与牌面用同一个比例，见 handFan.GLYPH_RATIO
          "--uno-hand-glyph-size": `${(GLYPH_RATIO * fan.cardWidth).toFixed(3)}px`,
        } as CSSProperties
      }
    >
      {match.hand.map((card, index) => {
        const playable = cardStates.get(card.id) === "playable";
        const rad = ((fan.cards[index]?.rotateDeg ?? 0) * Math.PI) / 180;
        // 这张牌变换后的牌面中心（牌桌坐标）：摸牌飞入的终点
        // （centerX / pivotY 是容器内坐标，加回容器左缘 / 顶边换算）
        const cardCx =
          hand.left +
          fan.centerX +
          Math.sin(rad) * (fan.radius + fan.cardHeight / 2);
        const cardCy =
          fanTop +
          fan.pivotY -
          Math.cos(rad) * (fan.radius + fan.cardHeight / 2) -
          (fan.cards[index]?.lift ?? 0);
        const flying = drawnFly?.cardIds.includes(card.id) ?? false;
        return (
          <button
            key={flying ? `${card.id}#${drawnFly?.epoch ?? 0}` : card.id}
            type="button"
            className={[styles.handCard, playable ? styles.playable : ""]
              .filter(Boolean)
              .join(" ")}
            style={cardPose(fan, index)}
            aria-label={cardFaceLabel(card)}
            disabled={disabled}
            onClick={() => onCardClick(card.id)}
          >
            <span
              className={
                flying
                  ? `${styles.faceWrap} ${styles.drawnIn}`
                  : styles.faceWrap
              }
              style={
                flying
                  ? ({
                      "--fly-x": `${pileCx - cardCx}px`,
                      "--fly-y": `${pileCy - cardCy}px`,
                    } as CSSProperties)
                  : undefined
              }
            >
              <HandCardFace
                card={card}
                state={playable ? "playable" : "dimmed"}
              />
            </span>
          </button>
        );
      })}
      {/* 被出的牌按原位置留淡出占位（aria-hidden，读屏不读；pointer-events 已关） */}
      {leavingCard !== undefined && leavingPose !== undefined && (
        <div
          className={styles.leavingCard}
          aria-hidden="true"
          style={{
            left: leavingPose.left,
            top: leavingPose.top,
            width: leavingFan?.cardWidth,
            zIndex: (leavingCard.index ?? 0) + 1,
            transform: `rotate(${leavingPose.rotateDeg}deg) translateY(-${leavingFan?.radius ?? 0}px) translateY(-${metrics.handLift}px)`,
          }}
        >
          <div className={styles.leavingFace}>
            <HandCardFace card={leavingCard.card} state="normal" />
          </div>
        </div>
      )}
    </div>
  );
}
