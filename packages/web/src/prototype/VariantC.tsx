// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 变体 C「沉浸版」：头像优先的满幅构图。对手大头像沿牌桌上沿的一条弧线排布
// （沿用 seatSlots 的 side/index/total 定段落：左边座位落弧线左段、顶边落中段、
// 右边落右段，2 人时对手在顶部中央），牌背呈径向光环散在头像后（张数 = 手牌数，
// 多时压紧只露边）；中央是大弃牌堆 + 发光方向环，摸牌堆斜放在环右侧；手牌是
// 更深的「捧牌」弧（牌宽 1.2×、总角度 1.15× 于滑块值）；阶段按钮是一行浮动胶囊，
// 提示在胶囊行上方。像素位置按视口框尺寸（view.frame）在这里算；框高 < 480 用紧凑摆法。
import type { CSSProperties } from "react";
import type { Color } from "@uno/client-core";
import CardFace, { ColorShape } from "../CardFace";
import { cardFaceLabel, COLOR_NAMES } from "../cardFaceLabel";
import Avatar from "./Avatar";
import CardBack from "./CardBack";
import { CardBackStack } from "./CardBackFan";
import ColorPick from "./ColorPick";
import DirectionRing from "./DirectionRing";
import { computeFan } from "./fanGeometry";
import {
  discardScatter,
  isMyTurn,
  placeholderButtons,
  playableIds,
  shouldShowDrawHint,
  TURN_SECONDS,
  visibleDiscard,
  type AvatarStyle,
  type Player,
} from "./prototypeState";
import { seatSlots, type SeatSlot } from "./seatLayout";
import type { VariantProps } from "./variantProps";
import styles from "./VariantC.module.css";

const COLOR_VAR: Record<Color, string> = {
  red: "var(--uno-card-red)",
  yellow: "var(--uno-card-yellow)",
  green: "var(--uno-card-green)",
  blue: "var(--uno-card-blue)",
};

/** 滑块系数：C 的手牌牌宽 1.2×、扇形总角度 1.15× */
const CARD_WIDTH_FACTOR = 1.2;
const FAN_ANGLE_FACTOR = 1.15;

/** 牌桌四周留白 */
const EDGE = 8;
/** 框高低于它就用紧凑摆法（手机横屏） */
const SHORT_FRAME = 480;

function clamp(min: number, value: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 弧线段落（占整条弧的比例）：左边 / 顶边 / 右边；紧凑框的顶边段落收窄一点 */
const ARC_SEGMENTS = {
  wide: {
    left: [0, 0.34],
    top: [0.32, 0.68],
    right: [0.66, 1],
  },
  tight: {
    left: [0, 0.3],
    top: [0.36, 0.64],
    right: [0.7, 1],
  },
} as const;

/** 座位（对手与我共用）：大头像 + 名字 + 张数；对手加径向牌背光环 */
function Seat({
  player,
  avatarStyle,
  isCurrent,
  isMe = false,
  compact,
  av,
  font,
}: {
  player: Player;
  avatarStyle: AvatarStyle;
  isCurrent: boolean;
  isMe?: boolean;
  compact: boolean;
  av: number;
  font: number;
}) {
  const n = Math.max(0, Math.min(60, player.handCount));
  // 张数多时牌背缩小并压紧（只露边）
  const backW = av * (0.4 - Math.min(0.1, (n - 1) * 0.018));
  const haloR = av * (compact ? 0.62 : 0.8);
  const spread = n <= 1 ? 0 : Math.min(96, 20 * (n - 1));
  return (
    <div
      className={styles.seat}
      style={
        {
          fontSize: font,
          "--proto-avatar-size": `${av}px`,
        } as CSSProperties
      }
    >
      <div className={styles.avatarBox}>
        {!isMe && (
          <span
            className={styles.halo}
            aria-hidden="true"
            style={{ "--proto-back-width": `${backW}px` } as CSSProperties}
          >
            {Array.from({ length: n }, (_, index) => {
              const angle =
                n > 1 ? -90 - spread / 2 + (spread * index) / (n - 1) : -90;
              return (
                <CardBack
                  key={index}
                  className={styles.haloBack}
                  style={{
                    transform: `translate(-50%, -50%) rotate(${angle}deg) translateY(-${haloR}px)`,
                  }}
                />
              );
            })}
          </span>
        )}
        <Avatar
          playerId={player.id}
          nickname={player.nickname}
          style={avatarStyle}
          active={isCurrent}
        />
        {isCurrent && (
          <span
            className={styles.timer}
            aria-label={`回合计时 ${TURN_SECONDS} 秒`}
          >
            {TURN_SECONDS}
          </span>
        )}
      </div>
      <div className={styles.meta}>
        <span className={styles.name}>{player.nickname}</span>
        <span className={styles.countRow}>
          <span className={styles.count}>{player.handCount} 张</span>
          {player.isHost && <span className={styles.host}>房主</span>}
          {player.handCount === 1 && <span className={styles.uno}>UNO!</span>}
          {player.takeover && <span className={styles.takeover}>托管中</span>}
        </span>
      </div>
    </div>
  );
}

function VariantC({ state, actions, view }: VariantProps) {
  const W = view.frame.width;
  const H = view.frame.height;
  const rootVars = {
    "--proto-pile-x": `${Math.round(W / 2)}px`,
    "--proto-pile-y": `${Math.round(H * 0.41)}px`,
  } as CSSProperties;
  // 视口框还没量到尺寸（首帧）时先只铺一层
  if (W < 50 || H < 50) {
    return <div className={styles.root} style={rootVars} />;
  }

  const me = state.players[0];
  const slots = seatSlots(state.players, state.direction);
  const playable = playableIds(state);
  const visible = visibleDiscard(state);
  const myTurn = isMyTurn(state);

  // ===== 尺寸（都按框高缩放）=====
  const compact = H < SHORT_FRAME;
  const av = compact ? clamp(30, H * 0.1, 48) : clamp(36, H * 0.09, 64);
  const font = compact ? clamp(10, H * 0.024, 12) : clamp(11, H * 0.018, 13);
  const menuSize = compact ? 30 : 44;
  const recentW = compact ? 118 : 170;

  // ===== 中央：弃牌堆 + 方向环 + 摸牌堆 =====
  const discardW = compact
    ? clamp(48, H * 0.19, 150)
    : clamp(80, H * 0.205, 150);
  const ring = discardW * 1.85;
  const ringCx = W / 2;
  const ringCy = compact ? H * 0.45 : H * 0.41;
  const pileW = compact ? clamp(22, H * 0.086, 48) : clamp(28, H * 0.086, 64);
  const pileExtra = 9;
  const pileH = pileW * 1.5 + pileExtra;
  const pileLeft = Math.round(ringCx + ring / 2 + (compact ? 8 : 12));
  const pileTop = Math.round(ringCy - pileH / 2 + (compact ? 4 : 8));
  const pileCx = pileLeft + (pileW + pileExtra) / 2;

  // ===== 座位弧线：φ 从 -Φ/2 到 +Φ/2（0 = 顶部中央）=====
  const seatTopY = av * 0.62 + 8;
  const phiTotal = Math.min(150, 80 + (slots.length - 1) * 12);
  const maxPhiRad = (0.46 * phiTotal * Math.PI) / 180;
  // 弧线横向幅度：不要伸进左上角最近动作区和右边缘
  const ampA = Math.min(
    W * 0.4,
    (W / 2 - recentW - av * 0.75) / Math.max(0.35, Math.sin(maxPhiRad)),
  );
  const ampB = H * 0.36;
  function seatPos(slot: SeatSlot): { x: number; y: number } {
    const segments = compact ? ARC_SEGMENTS.tight : ARC_SEGMENTS.wide;
    const [start, end] = segments[slot.side];
    const s = (slot.index + 0.5) / slot.total;
    const frac = start + s * (end - start);
    const rad = ((frac - 0.5) * phiTotal * Math.PI) / 180;
    return {
      x: W / 2 + ampA * Math.sin(rad),
      y: seatTopY + ampB * (1 - Math.cos(rad)),
    };
  }

  // ===== 我的手牌：更深的捧牌弧（牌宽 1.2×、角度 1.15×）=====
  const handTopMin = ringCy + ring / 2 + (compact ? 30 : 44);
  const fan = computeFan({
    count: state.hand.length,
    cardWidth: view.cardWidth * CARD_WIDTH_FACTOR,
    maxAngleDeg: view.fanAngle * FAN_ANGLE_FACTOR,
    bounds: { left: EDGE, right: W - EDGE, maxHeight: H - handTopMin },
    avoidLeft: Math.max(110, av + 46),
  });

  const buttons: Array<{
    key: string;
    label: string;
    primary?: boolean;
    onClick?: () => void;
  }> = [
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

  return (
    <div
      className={styles.root}
      style={{ ...rootVars, fontSize: font } as CSSProperties}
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
        style={{ top: menuSize + (compact ? 6 : 8), maxWidth: recentW }}
        aria-label="最近动作"
      >
        {state.recentActions.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>

      {/* 对手座位：沿牌桌上沿的弧线排布 */}
      {slots.map((slot) => {
        const pos = seatPos(slot);
        return (
          <div
            key={slot.player.id}
            className={styles.seatAnchor}
            style={{
              left: pos.x,
              top: pos.y,
            }}
          >
            <Seat
              player={slot.player}
              avatarStyle={view.avatarStyle}
              isCurrent={state.currentPlayerId === slot.player.id}
              compact={compact}
              av={av}
              font={font}
            />
          </div>
        );
      })}

      {/* 中央：发光方向环 + 最近 5 张弃牌（偏转由牌 id 哈希算出），顶牌滑入 */}
      <div
        className={styles.ring}
        style={
          {
            left: ringCx - ring / 2,
            top: ringCy - ring / 2,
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

      {/* 当前颜色文字：环的左侧一行（不显示「出牌方向」文字） */}
      <div
        className={styles.colorText}
        style={{ left: ringCx - ring / 2 - 12, top: ringCy }}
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

      {/* 摸牌堆：贴在环右侧、略带旋转（像随手放在桌上）；轮到我时可点 */}
      <button
        type="button"
        className={styles.drawPile}
        style={
          {
            left: pileLeft,
            top: pileTop,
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
          style={{ left: pileCx, top: pileTop - (compact ? 24 : 36) }}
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

      {/* 我的手牌：捧牌弧形 */}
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

      {/* 操作区：提示在上一行，阶段按钮是一行浮动胶囊（不被抬起的手牌盖住） */}
      <div
        className={styles.action}
        style={{
          left: fan.count > 0 ? fan.centerX : W / 2,
          bottom: fan.areaHeight + 6,
        }}
      >
        {state.hint !== undefined && (
          <p className={styles.hintPill} aria-live="polite">
            {state.hint.text}
          </p>
        )}
        {buttons.length > 0 && (
          <div className={styles.capsules}>
            {buttons.map((button) => (
              <button
                key={button.key}
                type="button"
                className={
                  button.primary
                    ? `${styles.capsule} ${styles.capsulePrimary}`
                    : styles.capsule
                }
                onClick={button.onClick}
              >
                {button.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 我的座位：左下角 */}
      <div className={styles.mySeat}>
        <Seat
          player={me}
          avatarStyle={view.avatarStyle}
          isMe
          isCurrent={myTurn}
          compact={compact}
          av={av}
          font={font}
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

VariantC.displayName = "沉浸版";

export default VariantC;
