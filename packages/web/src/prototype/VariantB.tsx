// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=B
// 变体 B「紧凑版」：为 740×360 这类矮横屏做的信息密度优先摆法——
//   座位是细横条（头像 + 昵称 + 张数并排，对手的牌背是薄叠）：顶部一排、左右竖排；
//   中央是小方向环 + 弃牌堆，摸牌堆紧挨右侧，「点击摸牌」提示在摸牌堆上方；
//   阶段按钮与提示收在右下角竖排 dock；手牌是贴底的紧凑扇形（牌宽/角度 = 滑块 × 0.75）；
//   我的座位条在左下角，菜单按钮与最近动作在左上角。
// 像素位置全部按视口框尺寸（view.frame）在这里算；框高 < 480 时边距更紧。
import type { CSSProperties } from "react";
import type { Color } from "@uno/client-core";
import CardFace, { ColorShape } from "../CardFace";
import { cardFaceLabel, COLOR_NAMES } from "../cardFaceLabel";
import ActionOverlay, { type ActionOverlayButton } from "./ActionOverlay";
import { CardBackStack } from "./CardBackFan";
import ColorPick from "./ColorPick";
import DirectionRing from "./DirectionRing";
import VariantBSeat from "./VariantBSeat";
import { computeFan } from "./fanGeometry";
import {
  discardScatter,
  isMyTurn,
  placeholderButtons,
  playableIds,
  shouldShowDrawHint,
  TURN_SECONDS,
  visibleDiscard,
} from "./prototypeState";
import { seatSlots } from "./seatLayout";
import type { VariantProps } from "./variantProps";
import styles from "./VariantB.module.css";

const COLOR_VAR: Record<Color, string> = {
  red: "var(--uno-card-red)",
  yellow: "var(--uno-card-yellow)",
  green: "var(--uno-card-green)",
  blue: "var(--uno-card-blue)",
};

/** 手牌系数：滑块牌宽 / 角度 × 0.75（默认滑块下 ≈ 83px / 45°） */
const CARD_SCALE = 0.75;
const ANGLE_SCALE = 0.75;
/** 框高低于它用更紧的边距（小横屏） */
const SHORT_FRAME = 480;
/** 摸牌堆牌背的错位（与 CardBackStack 一致） */
const PILE_STEP = 3;

function clamp(min: number, value: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function VariantB({ state, actions, view }: VariantProps) {
  const W = view.frame.width;
  const H = view.frame.height;
  // 视口框还没量到尺寸（首帧）时先只铺一层
  if (W < 50 || H < 50) {
    return <div className={styles.root} />;
  }

  const me = state.players[0];
  const slots = seatSlots(state.players, state.direction);
  const playable = playableIds(state);
  const visible = visibleDiscard(state);
  const myTurn = isMyTurn(state);

  // ===== 尺寸（都按框尺寸缩放）=====
  const compact = H < SHORT_FRAME;
  const edge = compact ? 4 : 8;
  const avatar = Math.round(clamp(22, H * 0.07, 28));
  const barH = Math.round(clamp(30, H * 0.088, 44));
  const seatFont = Math.round(clamp(10, H * 0.031, 13));
  const smallFont = Math.round(clamp(10, H * 0.03, 12));
  const hintFont = Math.round(clamp(11, H * 0.032, 14));
  const menuSize = Math.round(clamp(24, H * 0.078, 34));
  const backW = Math.round(clamp(10, H * 0.036, 15));
  const discardW = Math.round(clamp(52, H * 0.175, 108));
  const ring = Math.round(discardW * 1.75);
  const pileW = Math.round(clamp(26, H * 0.095, 56));
  const pileExtra = PILE_STEP * 3;
  const pileH = Math.round(pileW * 1.5) + pileExtra;
  const dockW = Math.round(clamp(140, W * 0.2, 176));
  const barW = Math.round(clamp(120, W * 0.205, 185));
  const stackW = Math.round(clamp(34, barW * 0.3, 64));
  const mySeatW = Math.round(clamp(100, W * 0.15, 132));

  // ===== 位置 =====
  const ringCx = Math.round(W * 0.4);
  const ringCy = Math.round(H * 0.42);
  const ringR = Math.round(ring / 2);
  // 当前颜色文字在环正下方；手牌区上界要让它完整露出
  const colorRowTop = ringCy + ringR + 6;
  const handTopMin = colorRowTop + Math.round(hintFont * 1.4) + 6;
  const pileLeft = ringCx + ringR + 8;
  const pileTop = Math.round(ringCy - pileH / 2);
  const pileCx = pileLeft + Math.round((pileW + pileExtra) / 2);
  // 手牌右界给右下角 dock 让位（dock 空着时也预留，避免牌来回跳）
  const handLeft = edge + mySeatW + 6;
  const handRight = W - edge - dockW - 6;

  const fan = computeFan({
    count: state.hand.length,
    cardWidth: Math.round(view.cardWidth * CARD_SCALE),
    maxAngleDeg: view.fanAngle * ANGLE_SCALE,
    bounds: { left: handLeft, right: handRight, maxHeight: H - handTopMin },
  });

  // ===== 座位几何 =====
  const topTotal = slots.filter((slot) => slot.side === "top").length;
  const topSpacing = Math.min(
    barW + 24,
    Math.floor((W - edge * 2) / Math.max(1, topTotal)),
  );
  const recentChipH = Math.round(smallFont * 1.35) + 4;
  const leftStartY =
    8 + menuSize + 4 + state.recentActions.length * (recentChipH + 2) + 6;
  const sideStep = barH + 6;
  const rightStartY = edge + barH + 6;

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
  const dockVisible = buttons.length > 0 || state.hint !== undefined;

  const rootVars = {
    "--proto-pile-x": `${ringCx}px`,
    "--proto-pile-y": `${ringCy}px`,
    "--proto-avatar-size": `${avatar}px`,
    "--proto-back-width": `${backW}px`,
    "--b-bar-h": `${barH}px`,
    "--b-bar-font": `${seatFont}px`,
    "--b-back": `${backW}px`,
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
        style={{ width: menuSize, height: menuSize }}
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
        style={{ top: menuSize + 12, fontSize: smallFont }}
        aria-label="最近动作"
      >
        {state.recentActions.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>

      {/* 对手座位：顶部一排横条 / 左右两侧竖排（同一种细横条） */}
      {slots.map((slot) => {
        const anchorStyle: CSSProperties =
          slot.side === "top"
            ? {
                left: W / 2 + (slot.index - (topTotal - 1) / 2) * topSpacing,
                top: edge,
              }
            : slot.side === "left"
              ? { left: edge, top: leftStartY + slot.index * sideStep }
              : { right: edge, top: rightStartY + slot.index * sideStep };
        return (
          <div
            key={slot.player.id}
            className={
              slot.side === "top"
                ? `${styles.seatAnchor} ${styles.seatCenter}`
                : styles.seatAnchor
            }
            style={anchorStyle}
          >
            <VariantBSeat
              player={slot.player}
              avatarStyle={view.avatarStyle}
              isCurrent={state.currentPlayerId === slot.player.id}
              turnSeconds={TURN_SECONDS}
              width={barW}
              stackWidth={stackW}
              backWidth={backW}
            />
          </div>
        );
      })}

      {/* 弃牌堆：方向环外圈 + 最近 5 张（偏转由牌 id 哈希算出），顶牌从出牌者方向滑入 */}
      <div
        className={styles.ring}
        style={
          {
            left: ringCx - ringR,
            top: ringCy - ringR,
            width: ring,
            height: ring,
            "--uno-card-width-discard": `${discardW}px`,
          } as CSSProperties
        }
      >
        <DirectionRing
          color={state.currentColor}
          direction={state.direction}
          className={styles.ringSvg}
        />
        {visible.map((card, index) => {
          const scatter = discardScatter(card.id);
          const isTop = index === visible.length - 1;
          return (
            <div
              key={card.id}
              className={styles.discardCard}
              style={{
                transform: `translate(-50%, -50%) rotate(${scatter.rotateDeg}deg) translate(${scatter.dx}px, ${scatter.dy}px)`,
              }}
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

      {/* 摸牌堆：本身是按钮，轮到我时可点，紧挨方向环右侧 */}
      <button
        type="button"
        className={styles.drawPile}
        style={
          {
            left: pileLeft,
            top: pileTop,
            fontSize: smallFont,
            "--proto-back-width": `${pileW}px`,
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
          className={styles.drawHint}
          style={{ left: pileCx, top: pileTop - 26, fontSize: hintFont }}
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

      {/* 当前颜色文字（环的颜色 = 当前颜色，不显示「出牌方向」文字） */}
      <div
        className={styles.colorRow}
        style={{ left: ringCx, top: colorRowTop, fontSize: smallFont }}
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

      {/* 我的手牌：贴底的紧凑扇形 */}
      <div className={styles.hand} style={{ height: fan.areaHeight }}>
        {state.hand.map((card, index) => {
          const pose = fan.cards[index];
          if (pose === undefined) {
            return null;
          }
          const selected = card.id === state.selectedId;
          const rad = (pose.rotateDeg * Math.PI) / 180;
          const cardCx =
            fan.centerX + Math.sin(rad) * (fan.radius + fan.cardHeight / 2);
          const cardCy =
            H -
            fan.areaHeight +
            fan.pivotY -
            Math.cos(rad) * (fan.radius + fan.cardHeight / 2);
          const cardStyle = {
            left: fan.centerX - fan.cardWidth / 2,
            top: fan.pivotY - fan.cardHeight,
            width: fan.cardWidth,
            zIndex: selected ? fan.count + 1 + index : index + 1,
            "--uno-card-width-hand": `${fan.cardWidth}px`,
            transform: `rotate(${pose.rotateDeg}deg) translateY(-${fan.radius}px)${
              selected ? ` translateY(-${fan.lift}px)` : ""
            }`,
          } as CSSProperties;
          return (
            <button
              key={card.id}
              type="button"
              className={
                selected
                  ? `${styles.handCard} ${styles.selected}`
                  : styles.handCard
              }
              style={cardStyle}
              aria-pressed={selected}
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
                    "--fly-x": `${pileCx - cardCx}px`,
                    "--fly-y": `${pileTop - cardCy}px`,
                  } as CSSProperties
                }
              >
                <CardFace
                  card={card}
                  state={playable.has(card.id) ? "playable" : "dimmed"}
                />
              </span>
            </button>
          );
        })}
      </div>

      {/* 操作区 dock：右下角竖排，阶段按钮与提示都在里面（空着时不渲染，位置已预留） */}
      {dockVisible && (
        <div
          className={styles.dock}
          style={{ right: edge, bottom: edge, width: dockW }}
          role="group"
          aria-label="操作区"
        >
          <ActionOverlay hint={state.hint?.text} buttons={buttons} />
        </div>
      )}

      {/* 我的座位条：左下角 */}
      <div
        className={styles.mySeat}
        style={{ left: edge, bottom: edge, width: mySeatW }}
      >
        <VariantBSeat
          player={me}
          avatarStyle={view.avatarStyle}
          isMe
          isCurrent={myTurn}
          turnSeconds={TURN_SECONDS}
          width={mySeatW}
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

VariantB.displayName = "紧凑版";

export default VariantB;
