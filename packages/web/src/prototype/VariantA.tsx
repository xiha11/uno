// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 变体 A「参考图版」：照参考图构图——
//   对手座位块（SeatBlock）：顶部一排横排块贴上沿（头像在左、右边三行：昵称 / 手牌数 / 徽章），
//   左右两列竖排块贴边（头像在上、下面三行）；牌背扇（OpponentBacks）塞在块朝桌心那一侧的后面、
//   向桌心展开（顶部：挂在块的下沿、牌身倒置；左右：在块的内侧、牌顶朝桌心）；
//   弃牌堆居中，外套明显更大的方向环；摸牌堆在环右侧，「当前颜色」在摸牌堆下方；
//   底部手牌大扇形、下缘伸出屏幕，可出的牌抬起发光，不可出的留在基线压暗；
//   操作区浮在手牌上方居中；我的座位块（横排：我 / 手牌数 / 回合计时秒数）在左下角；
//   菜单按钮与最近动作在左上角。
// 版面全部是视口常量（layoutMetrics.ts），按牌桌框的尺寸取值：同一个视口下，不论几个人、
// 几张牌、什么阶段，每个元素的位置和大小都一样。座位只决定「用哪个槽」：
//   顶部座位槽 3 个（1 个对手用中间槽，2 个用左右槽，3 个全用）、左右座位槽各 2 个（单边 1 个时用上槽），
//   环、摸牌堆、操作区、手牌中心、我的座位块、菜单与最近动作都是固定坐标。// 手牌的扇形形状见 handFan.ts；牌宽滑块、角度滑块在固定值上乘系数。
import type { CSSProperties } from "react";
import type { Color } from "@uno/client-core";
import CardFace, { ColorShape } from "../CardFace";
import { cardFaceLabel, COLOR_NAMES } from "../cardFaceLabel";
import ActionOverlay, { type ActionOverlayButton } from "./ActionOverlay";
import { CardBackStack } from "./CardBackFan";
import ColorPick from "./ColorPick";
import DirectionRing from "./DirectionRing";
import HandCardFace from "./HandCardFace";
import { computeHandFan } from "./handFan";
import { layoutMetrics } from "./layoutMetrics";
import OpponentBacks from "./OpponentBacks";
import { DEFAULT_PARAMS } from "./prototypeHash";
import {
  discardScatter,
  isMyTurn,
  placeholderButtons,
  playableIds,
  shouldShowDrawHint,
  TURN_SECONDS,
  visibleDiscard,
} from "./prototypeState";
import { seatSlots, type SeatSlot } from "./seatLayout";
import SeatBlock from "./SeatBlock";
import type { VariantProps } from "./variantProps";
import styles from "./VariantA.module.css";

const COLOR_VAR: Record<Color, string> = {
  red: "var(--uno-card-red)",
  yellow: "var(--uno-card-yellow)",
  green: "var(--uno-card-green)",
  blue: "var(--uno-card-blue)",
};

/** 手牌：相邻两张错开的距离（占牌宽的比例）、单张转角上限（度）、总角度上限（度） */
const HAND_STEP_RATIO = 0.64;
const HAND_STEP_DEG = 3.5;
const HAND_MAX_ANGLE_DEG = 42;
/** 方向环线中心线半径（viewBox 单位，viewBox 半径 50）：原版 42 外面空着 8，环贴牌后把线推到外沿 */
const RING_ARC_RADIUS = 47;
/** 整个环绕中心顺时针转过的角度：缺口从「正右偏上 6°」转到正右 / 正左，箭头离散开的牌角更远 */
const RING_ROTATE_DEG = 6;
/** 箭头三角的径向半高 = 环线粗细 × 这个比例 */
const RING_HEAD_RATIO = 1.1;
/** 摸牌堆牌背堆：最多 4 张、每张错位 3px */
const PILE_EXTRA = 9;

function VariantA({ state, actions, view }: VariantProps) {
  const W = view.frame.width;
  const H = view.frame.height;
  // 视口框还没量到尺寸（首帧）时先只铺一层
  if (W < 50 || H < 50) {
    const emptyStyle = {
      "--proto-pile-x": `${Math.round(W / 2)}px`,
      "--proto-pile-y": `${Math.round(H * 0.35)}px`,
    } as CSSProperties;
    return <div className={styles.root} style={emptyStyle} />;
  }

  const m = layoutMetrics(W, H);
  const me = state.players[0];
  const slots = seatSlots(state.players, state.direction);
  const playable = playableIds(state);
  const visible = visibleDiscard(state);
  const myTurn = isMyTurn(state);
  const handCount = state.hand.length;

  // ===== 手牌：固定牌宽；滑块在固定值上乘系数 =====
  const fan = computeHandFan({
    count: handCount,
    cardWidth: m.handCardW * (view.cardWidth / DEFAULT_PARAMS.cardWidth),
    maxStepDeg: HAND_STEP_DEG * (view.fanAngle / DEFAULT_PARAMS.fanAngle),
    maxAngleDeg: HAND_MAX_ANGLE_DEG * (view.fanAngle / DEFAULT_PARAMS.fanAngle),
    stepRatio: HAND_STEP_RATIO,
    maxWidth: m.handMaxW,
    centerX: m.handCx,
    cut: m.handCut,
    lift: m.handLift,
  });
  // 容器底边在牌桌底边下方 cut × 牌高 + endDrop + 抬起余量 + 1px：中间牌恰好伸出 cut，
  // 两端牌的底角落在容器底上方 1px，抬起后的牌顶在容器内
  const handBottom = -(m.handCut * fan.cardHeight + fan.endDrop + fan.lift + 1);

  // ===== 牌堆：环、弃牌、操作区、摸牌堆 =====
  const ringLeft = m.ringCx - m.ringSize / 2;
  const ringTop = m.ringCy - m.ringSize / 2;
  // 环线粗细换算成 viewBox 单位（100 = 环径）
  const ringStrokeUnits = (m.ringStroke * 100) / m.ringSize;
  // 操作区顶 = 环底 + actionGap
  const actionTop = ringTop + m.ringSize + m.actionGap;
  // 「点击摸牌 → 牌堆 → 剩余张数 → 当前颜色」作为一列，牌堆中心与环心齐平
  const labelH = Math.ceil(m.smallFont * 1.2);
  const hintH = Math.ceil(m.hintFont * 1.2) + 2;
  const pileBoxW = m.pileBackW + PILE_EXTRA;
  const pileH = Math.round(m.pileBackW * 1.5) + PILE_EXTRA;
  const pileLeft = Math.round(m.pileCx - pileBoxW / 2);
  const pileTop = Math.round(m.ringCy - pileH / 2);
  const colorTextTop = pileTop + pileH + 2 + labelH + 2 + labelH / 2;
  const hintTop = pileTop - hintH - m.hintGap;

  // ===== 座位：只决定用哪个槽 =====
  // 顶边：1 个对手用中间槽，2 个用左右槽，3 个全用（边内序号自左而右）
  const topSlot = (slot: SeatSlot): number =>
    slot.total === 1 ? 1 : slot.total === 2 ? slot.index * 2 : slot.index;
  // 左边 index 自下而上、右边自上而下：都换成「自上而下的槽序」，单边 1 个时落在上槽
  const sideSlot = (slot: SeatSlot): number =>
    slot.side === "left" ? slot.total - 1 - slot.index : slot.index;
  const seatStyle = (slot: SeatSlot): CSSProperties => {
    if (slot.side === "top") {
      const x = m.topSeatX[topSlot(slot)] ?? 0.5;
      return { left: `${x * 100}%`, top: m.topSeatY };
    }
    const row = sideSlot(slot);
    return {
      top: Math.round((row === 0 ? m.sideSeatY[0] : m.sideSeatY[1]) * H),
      ...(slot.side === "left"
        ? { left: m.sideSeatX }
        : { right: m.sideSeatX }),
    };
  };

  const buttons: ActionOverlayButton[] = [
    ...placeholderButtons(state).map((button) => ({
      key: button.key,
      label: button.label,
    })),
    ...(state.drawnCardId !== undefined
      ? [
          {
            key: "keep",
            label: "保留",
            primary: true,
            onClick: actions.onKeepDrawn,
          },
        ]
      : []),
  ];

  const rootVars = {
    // 选色弹层盖在弃牌堆上
    "--proto-pile-x": `${m.ringCx}px`,
    "--proto-pile-y": `${m.ringCy}px`,
    "--proto-avatar-size": `${m.avatar}px`,
    "--proto-seat-font": `${m.seatFont}px`,
    "--proto-seat-line": `${m.seatLine}px`,
    "--proto-seat-gap": `${m.seatGap}px`,
    "--proto-seat-pad-v": `${m.seatPadV}px`,
    "--proto-seat-pad-h": `${m.seatPadH}px`,
    "--proto-seat-text-min": `${m.seatTextMin}px`,
    "--proto-badge-font": `${m.badgeFont}px`,
    "--proto-timer-offset": `${m.timerOffset}px`,
    // 顶部对手块固定宽度（我的座位块按内容）
    "--proto-seat-row-w": `${m.seatRowW}px`,
    // 牌心内容在牌内的水平位置（露出的一段里居中，见 handFan.ts）
    "--proto-center-x": fan.centerRatio.toFixed(3),
  } as CSSProperties;

  return (
    <div
      className={styles.root}
      style={rootVars}
      onClick={actions.onTableClick}
    >
      {/* 左上角：菜单按钮 + 最近动作（最多 2 行） */}
      <button
        type="button"
        className={styles.menu}
        data-a="menu"
        style={{
          width: m.menuSize,
          height: m.menuSize,
          top: m.edge,
          left: m.edge,
        }}
        aria-label="菜单（占位）"
        onClick={(event) => event.stopPropagation()}
      >
        <svg
          viewBox="0 0 24 24"
          width="60%"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M4 6h16M4 12h16M4 18h16"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <ul
        className={styles.recent}
        data-a="recent"
        style={{
          top: m.edge + m.menuSize + m.recentGap,
          left: m.edge,
          fontSize: m.smallFont,
        }}
        aria-label="最近动作"
      >
        {state.recentActions.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>

      {/* 对手座位块：顶部一排横排块 / 左右两列竖排块，各落进固定的槽；牌背扇塞在块的内侧后面（SeatBlock 的子元素） */}
      {slots.map((slot) => {
        const isTop = slot.side === "top";
        return (
          <div
            key={slot.player.id}
            className={
              isTop
                ? `${styles.seatAnchor} ${styles.seatTop}`
                : styles.seatAnchor
            }
            style={seatStyle(slot)}
            data-a="seat"
            data-a-side={slot.side}
            data-a-slot={slot.side === "top" ? topSlot(slot) : sideSlot(slot)}
          >
            <SeatBlock
              player={slot.player}
              avatarStyle={view.avatarStyle}
              layout={isTop ? "row" : "column"}
              isCurrent={state.currentPlayerId === slot.player.id}
              turnSeconds={TURN_SECONDS}
            >
              <OpponentBacks
                count={slot.player.handCount}
                side={slot.side}
                backWidth={m.backW}
                overlap={m.backOverlap}
              />
            </SeatBlock>
          </div>
        );
      })}

      {/* 弃牌堆：方向环外圈 + 最近 5 张（偏转由牌 id 哈希算出），顶牌从出牌者方向滑入 */}
      <div
        className={styles.ring}
        data-a="ring"
        style={
          {
            left: ringLeft,
            top: ringTop,
            width: m.ringSize,
            height: m.ringSize,
            "--uno-card-width-discard": `${Math.round(m.discardW)}px`,
          } as CSSProperties
        }
      >
        <DirectionRing
          color={state.currentColor}
          direction={state.direction}
          className={styles.ringSvg}
          strokeWidth={ringStrokeUnits}
          arcRadius={RING_ARC_RADIUS}
          headHalfWidth={RING_HEAD_RATIO * ringStrokeUnits}
          rotateDeg={RING_ROTATE_DEG}
        />
        {visible.map((card, index) => {
          const scatter = discardScatter(card.id);
          const isTop = index === visible.length - 1;
          // 哈希给的散开量（±24°、±6px）按比例收到这个视口的上限
          return (
            <div
              key={card.id}
              className={styles.discardCard}
              style={
                {
                  transform: `translate(-50%, -50%) rotate(${(scatter.rotateDeg * m.scatterDeg) / 24}deg) translate(${(scatter.dx * m.scatterShift) / 6}px, ${(scatter.dy * m.scatterShift) / 6}px)`,
                } as CSSProperties
              }
            >
              {isTop ? (
                <div className={styles.slideIn}>
                  <CardFace
                    card={card}
                    size="discard"
                    chosenColor={state.currentColor}
                  />
                </div>
              ) : (
                <CardFace card={card} size="discard" />
              )}
            </div>
          );
        })}
      </div>

      {/* 摸牌堆：本身是按钮，轮到我时可点 */}
      <button
        type="button"
        className={styles.drawPile}
        data-a="pile"
        style={
          {
            left: pileLeft,
            top: pileTop,
            fontSize: m.smallFont,
            "--proto-back-width": `${m.pileBackW}px`,
          } as CSSProperties
        }
        disabled={!myTurn || state.colorPickFor !== undefined}
        aria-label={`摸牌堆，剩余 ${state.deck.length} 张`}
        onClick={(event) => {
          event.stopPropagation();
          actions.onDraw();
        }}
      >
        <CardBackStack
          count={Math.min(4, Math.max(1, Math.ceil(state.deck.length / 10)))}
        />
        <span className={styles.drawCount}>剩余 {state.deck.length} 张</span>
      </button>
      {shouldShowDrawHint(state) && (
        <div
          className={
            m.compact
              ? `${styles.drawHint} ${styles.drawHintRow}`
              : styles.drawHint
          }
          style={{ left: m.pileCx, top: hintTop, fontSize: m.hintFont }}
        >
          点击摸牌
          <svg
            className={styles.arrow}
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

      {/* 当前颜色文字：摸牌堆下方第二行（环的颜色 = 当前颜色） */}
      <div
        className={styles.colorText}
        style={
          {
            left: m.pileCx,
            top: colorTextTop,
            fontSize: m.smallFont,
            transform: "translate(-50%, -50%)",
          } as CSSProperties
        }
      >
        当前颜色：
        <span
          className={styles.colorDot}
          style={{ color: COLOR_VAR[state.currentColor] }}
        >
          <ColorShape
            color={state.currentColor}
            className={styles.colorDotSvg}
          />
        </span>
        {COLOR_NAMES[state.currentColor]}
      </div>

      {/* 我的手牌：弧形扇形，容器底边伸到牌桌底边以下（下缘出屏） */}
      <div
        className={styles.hand}
        data-a="hand"
        data-a-step={fan.topStep.toFixed(2)}
        data-a-angle={fan.angleDeg.toFixed(2)}
        data-a-step-ratio={fan.stepRatio.toFixed(4)}
        style={{
          height: fan.areaHeight,
          bottom: handBottom,
        }}
      >
        {state.hand.map((card, index) => {
          const pose = fan.cards[index];
          if (pose === undefined) {
            return null;
          }
          const isPlayable = playable.has(card.id);
          const rad = (pose.rotateDeg * Math.PI) / 180;
          const cardCx =
            fan.centerX + Math.sin(rad) * (fan.radius + fan.cardHeight / 2);
          const cardCy =
            H +
            m.handCut * fan.cardHeight +
            fan.endDrop +
            fan.lift +
            1 -
            fan.areaHeight +
            fan.pivotY -
            Math.cos(rad) * (fan.radius + fan.cardHeight / 2);
          const cardStyle = {
            left: fan.centerX - fan.cardWidth / 2,
            top: fan.pivotY - fan.cardHeight,
            width: fan.cardWidth,
            // 右边的牌压在左边的牌上：每张左上角的信息栏始终露出，可出的牌不另提层级
            zIndex: index + 1,
            "--uno-card-width-hand": `${fan.cardWidth}px`,
            transform: `rotate(${pose.rotateDeg}deg) translateY(-${fan.radius}px)${
              isPlayable ? ` translateY(-${fan.lift}px)` : ""
            }`,
          } as CSSProperties;
          return (
            <button
              key={card.id}
              type="button"
              className={
                isPlayable
                  ? `${styles.handCard} ${styles.playable}`
                  : styles.handCard
              }
              style={cardStyle}
              data-a="card"
              data-a-playable={isPlayable ? "1" : "0"}
              aria-label={cardFaceLabel(card)}
              onClick={(event) => {
                event.stopPropagation();
                actions.onCardClick(card.id);
              }}
            >
              <span
                className={
                  card.id === state.drawnCardId
                    ? `${styles.faceWrap} ${styles.drawnIn}`
                    : styles.faceWrap
                }
                style={
                  {
                    "--fly-x": `${m.pileCx - cardCx}px`,
                    "--fly-y": `${pileTop - cardCy}px`,
                  } as CSSProperties
                }
              >
                <HandCardFace
                  card={card}
                  state={isPlayable ? "playable" : "dimmed"}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* 操作区：阶段按钮与提示，固定在手牌上方居中（与手牌同一个中心 x）；
          紧凑视口里按钮行落在环底与抬起的牌顶之间，提示行（有提示时才可见）压在抬起让出的空间上 */}
      <div
        className={styles.action}
        data-a="action"
        style={{ left: m.handCx, top: actionTop }}
      >
        <ActionOverlay hint={state.hint?.text} buttons={buttons} />
      </div>

      {/* 我的座位块：左下角横排（我 / 手牌数 / 回合计时秒数），没有牌背 */}
      <div
        className={styles.mySeat}
        data-a="my-seat"
        style={{ left: m.mySeatX, bottom: m.mySeatBottom }}
      >
        <SeatBlock
          player={me}
          avatarStyle={view.avatarStyle}
          layout="row"
          isMe
          isCurrent={myTurn}
          turnSeconds={TURN_SECONDS}
        />
      </div>

      {/* 选色弹层：居中盖在弃牌堆上 */}
      {state.colorPickFor !== undefined && (
        <ColorPick
          onPick={actions.onChooseColor}
          onCancel={actions.onCancelColorPick}
        />
      )}
    </div>
  );
}

VariantA.displayName = "参考图版";

export default VariantA;
