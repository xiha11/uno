import { Fragment } from "react";
import type { Card, MatchView } from "@uno/client-core";
import CardFace from "./CardFace";
import type { HandCardState } from "./matchControls";
import type { TableLayout } from "./tableLayout";
import styles from "./HandRow.module.css";

// 我的手牌一行（issue #25 横屏牌桌骨架）：放进 tableLayout 的手牌区域——
// 容器矩形（水平中心 = metrics.handCx、最大宽 = metrics.handMaxW、底边伸到
// 牌桌底边下方 metrics.handCut × 牌高 处）由布局内联下发，内容沿用旧版：
// 按 match.hand 的顺序（服务器已排好）排开；能出的 playable、不能出的
// dimmed（每张牌的状态 cardStates 由父级传入，判定见 matchControls.handCardStates），
// 点牌出牌（onCardClick 见 MatchTable 的 handleCardClick；响应窗口里能跳的
// 牌也高亮可点）。仍是现在的一行手牌，扇形与抬起由 #30 做。
// disabled：选色 / 选换牌对象弹层出现期间整行禁用（先完成选择才能继续），
// 未连接时也整行禁用（不能跳牌）。
// dealing 时每张牌带发牌飞入动画（按行内位置错开延迟，见样式 handRowDealing）；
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
  leavingCard: { card: Card; index: number } | undefined;
  /** 点手牌：可出的出牌（play / play_drawn / stack），见 MatchTable.handleCardClick */
  onCardClick: (cardId: string) => void;
}

export default function HandRow({
  match,
  layout,
  cardStates,
  disabled,
  dealing,
  leavingCard,
  onCardClick,
}: HandRowProps) {
  const { hand, metrics } = layout;
  return (
    <div
      className={[styles.handRow, dealing ? styles.handRowDealing : ""]
        .filter(Boolean)
        .join(" ")}
      style={{
        left: hand.left,
        top: hand.top,
        width: hand.width,
        // 底边在牌桌底边下方 handCut × 牌高 处（被牌桌框裁掉）：
        // 可见区顶含抬起量（handTop），高度 = 抬起量 + 牌高
        height: metrics.handLift + metrics.handCardH,
      }}
    >
      {match.hand.map((card, index) => (
        <Fragment key={card.id}>
          {leavingCard?.index === index && (
            <div className={styles.leavingCard} aria-hidden="true">
              <CardFace card={leavingCard.card} size="hand" />
            </div>
          )}
          <button
            type="button"
            className={styles.handCardButton}
            disabled={disabled}
            onClick={() => onCardClick(card.id)}
          >
            <CardFace
              card={card}
              size="hand"
              state={cardStates.get(card.id) ?? "normal"}
            />
          </button>
        </Fragment>
      ))}
      {/* 被出的牌原来是最后一张时，占位排在行尾 */}
      {leavingCard !== undefined && leavingCard.index === match.hand.length && (
        <div className={styles.leavingCard} aria-hidden="true">
          <CardFace card={leavingCard.card} size="hand" />
        </div>
      )}
    </div>
  );
}
