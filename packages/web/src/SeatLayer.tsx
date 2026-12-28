import { Fragment } from "react";
import type { CSSProperties } from "react";
import type { MatchView } from "@uno/client-core";
import Avatar from "./Avatar";
import { distinctAvatarTraits, type AvatarTraits } from "./avatarTraits";
import CardBack from "./CardBack";
import type { NicknameEntry } from "./describeEvent";
import { turnBadge } from "./matchControls";
import { computeOpponentFan, SIDE_ROTATION } from "./opponentFan";
import type { TableLayout, TableRect, TableSeatSlot } from "./tableLayout";
import { useRoomStore } from "./roomStore";
import { hostBadge, type SeatBadge } from "./seatBadges";
import { unoBadgeSeats } from "./unoBadge";
import type { TurnTimer } from "./turnTimer";
import { turnTimer } from "./turnTimer";
import styles from "./SeatLayer.module.css";

// 座位层（ticket #28，照原型分支的 SeatBlock/Avatar/OpponentBacks 重写）：
// 每个座位是一块小牌，放进 tableLayout 算出的固定矩形（对手按出牌顺序落
// 三条边的固定槽位，我固定左下角），位置和大小只由牌桌框尺寸决定、对局中
// 不变；换向后槽位分配随 direction 变，座位直接换位、不加动画。
// 摆法：顶部对手横排（头像在左，右边三行：昵称、手牌数、徽章），左右对手
// 竖排（头像在上，下面三行），我横排（「我」、手牌数、回合计时）。
// 块的宽高按视口固定：昵称超长省略，徽章一行放不下换行、放不下第二行的
// 部分裁掉（紧凑视口的块只容三行，徽章字号随之变小）。
// 头像（Avatar）按玩家 id 确定性生成，轮到的玩家动效更明显；回合计时徽章
// 挂在头像左上角，只出现在轮到的座位上，没有回合计时的对局（单人对 AI）
// 只靠头像动效表示轮到谁。现有的回合文字（「出牌中」「轮到你出牌」）保留
// 为无障碍名称（视觉隐藏），不再占徽章行。
// 对手手牌（#28）：座位块旁画出手牌张数那么多的牌背（CardBack），照
// opponentFan 的几何从座位块伸向桌心；扇的根部塞进座位块 8px、画在块的
// 后面（DOM 序在块之前，块的底色盖住根部），不盖徽章行。我不画牌背。
// 牌上带房主标记（issue #13 大厅同款）、托管中（issue #17）、只剩一张牌的
// UNO 标记（issue #13）与 +2/+4 的待摸张数——徽章行内容沿用旧版座位块。
// 昵称与托管标记来自房间快照的 seats；UNO 标记自算；回合计时自己订阅
// store——只有座位层用这份 client-core 每秒更新的剩余毫秒数，不计时
// （turnDeadline 为 null）或未连接时（没有新快照，继续倒数会误导）不显示。

interface SeatLayerProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 我自己的 playerId */
  meId: string;
  /** 房主的 playerId（房间快照的 hostPlayerId）：座位块上标记房主 */
  hostPlayerId: string;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 链路就绪（已连接且不在「回到座位」途中）：未连接时回合文字与回合计时不显示 */
  connected: boolean;
  /** 牌桌布局（MatchTable 量框后算出）：座位槽位、我的座位块矩形与度量 */
  layout: TableLayout;
}

/** 牌背扇的根部塞进座位块的深度（px）：tableLayout 的 backsReach 预留了这 8px */
const BACK_TUCK = 8;

/**
 * 牌背扇正方形在座位层里的位置：根部那条边（正方形靠座位块的一侧，转过后
 * 是块的某条边）塞进块内 BACK_TUCK px，扇自由端朝桌心伸出。
 */
function fanPlace(
  side: TableSeatSlot["side"],
  rect: TableRect,
  size: number,
): CSSProperties {
  if (side === "top") {
    return {
      left: rect.left + rect.width / 2 - size / 2,
      top: rect.top + rect.height - BACK_TUCK,
    };
  }
  if (side === "left") {
    return {
      left: rect.left + rect.width - BACK_TUCK,
      top: rect.top + rect.height / 2 - size / 2,
    };
  }
  return {
    left: rect.left + BACK_TUCK - size,
    top: rect.top + rect.height / 2 - size / 2,
  };
}

/** 一个对手的牌背扇：张数 = 手牌数，从座位块伸向桌心（照原型 OpponentBacks） */
function OpponentFan({
  slot,
  rect,
  count,
  backWidth,
}: {
  slot: TableSeatSlot;
  rect: TableRect;
  count: number;
  backWidth: number;
}) {
  const fan = computeOpponentFan(count, backWidth);
  if (fan.cards.length === 0) {
    return null;
  }
  return (
    <span
      className={styles.fan}
      style={{
        ...fanPlace(slot.side, rect, fan.size),
        width: fan.size,
        height: fan.size,
        transform: `rotate(${SIDE_ROTATION[slot.side]}deg)`,
      }}
      aria-hidden="true"
    >
      {fan.cards.map((card, index) => (
        <CardBack
          key={index}
          className={styles.fanCard}
          style={{
            left: card.left,
            top: card.top,
            transform: `rotate(${card.rotateDeg}deg) translateY(-${fan.radius}px)`,
          }}
        />
      ))}
    </span>
  );
}

/** 一个座位块要显示的内容 */
interface SeatBlockProps {
  /** 块的固定矩形（tableLayout 的槽位 / 我的座位块），left/top/width/height 内联下发 */
  rect: TableRect;
  /** 摆法：row 头像在左（顶部对手 / 我），column 头像在上（左右对手） */
  arrangement: "row" | "column";
  /** 头像特征（distinctAvatarTraits 按玩家 id 推导，撞车的错开） */
  traits: AvatarTraits;
  /** 轮到这个座位：头像动效更明显、回合计时出现 */
  isCurrent: boolean;
  /** 是我自己：名字固定显示「我」，第三行放回合计时、不挂徽章 */
  isMe: boolean;
  /** 名字：我是「我」，其他玩家用昵称（快照 seats 里查不到时「未知玩家」） */
  name: string;
  /** 手牌张数：我用 match.hand.length，其他玩家用快照的 handCount */
  handCount: number;
  /** 房主标记；不是房主是 undefined */
  host: SeatBadge | undefined;
  /** 托管中标记 */
  takeover: boolean;
  /** 只剩一张牌的 UNO 标记 */
  uno: boolean;
  /** 现有的回合文字（轮到你出牌 / 出牌中）：视觉隐藏，作无障碍名称；未连接时 undefined */
  turnText: string | undefined;
  /** 回合剩余秒数视图；不计时或未连接时 undefined */
  timer: TurnTimer | undefined;
  /** +2/+4 的累计待摸张数；没有待摸回应是 undefined */
  pendingDrawCount: number | undefined;
}

/** 回合计时：数字徽章（读屏走文字「N 秒 / 仅剩 N 秒」，见 turnTimer） */
function TurnTimerBadge({
  timer,
  className,
  urgentClassName,
}: {
  timer: TurnTimer;
  className: string;
  urgentClassName: string;
}) {
  return (
    <span
      className={timer.urgent ? `${className} ${urgentClassName}` : className}
    >
      <span aria-hidden="true">{timer.seconds}</span>
      <span className={styles.srOnly}>{timer.label}</span>
    </span>
  );
}

function SeatBlock({
  rect,
  arrangement,
  traits,
  isCurrent,
  isMe,
  name,
  handCount,
  host,
  takeover,
  uno,
  turnText,
  timer,
  pendingDrawCount,
}: SeatBlockProps) {
  const showTimer = isCurrent && timer !== undefined;
  return (
    <div
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      }}
      className={[
        styles.block,
        arrangement === "row" ? styles.row : styles.column,
        isMe ? styles.mySeat : "",
        isCurrent ? styles.currentSeat : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className={styles.avatarWrap}>
        <Avatar traits={traits} active={isCurrent} />
        {/* 回合计时（issue #9）：挂在头像左上角，只在轮到的座位上出现；
            醒目档换橙色（文案带「仅剩」，见 turnTimer.ts，不只靠颜色） */}
        {showTimer && timer !== undefined && !isMe && (
          <TurnTimerBadge
            timer={timer}
            className={styles.turnTimerBadge}
            urgentClassName={styles.turnTimerUrgent}
          />
        )}
      </div>
      <div className={styles.text}>
        <span className={`${styles.line} ${styles.name}`}>{name}</span>
        <span className={`${styles.line} ${styles.count}`}>{handCount} 张</span>
        {/* 第三行固定占位：没有徽章时留空，块的高度不随内容变 */}
        <span className={styles.line}>
          {/* 回合文字（「轮到你出牌 / 出牌中」）：保留为无障碍名称，视觉隐藏 */}
          {turnText !== undefined && (
            <span className={styles.srOnly}>{turnText}</span>
          )}
          {isMe ? (
            showTimer &&
            timer !== undefined && (
              <TurnTimerBadge
                timer={timer}
                className={styles.timerInline}
                urgentClassName={styles.timerInlineUrgent}
              />
            )
          ) : (
            <>
              {/* 房主：与大厅一致的胶囊徽章，排在状态标记之前 */}
              {host !== undefined && (
                <span className={`${styles.badge} ${styles.hostBadge}`}>
                  {host.text}
                </span>
              )}
              {/* 托管中（issue #17）：真人断线由 AI 代替决策 */}
              {takeover && (
                <span className={`${styles.badge} ${styles.takeoverBadge}`}>
                  托管中
                </span>
              )}
              {/* 只剩一张牌的玩家：文字加感叹号，不只靠颜色区分（issue #13） */}
              {uno && (
                <span className={`${styles.badge} ${styles.unoBadge}`}>
                  UNO!
                </span>
              )}
              {/* +2/+4 的被迫摸牌：被指到的就是当前玩家，所有人可见 */}
              {isCurrent && pendingDrawCount !== undefined && (
                <span className={`${styles.badge} ${styles.drawBadge}`}>
                  待摸 {pendingDrawCount} 张
                </span>
              )}
            </>
          )}
        </span>
      </div>
    </div>
  );
}

/** 我的座位下标；不在座位列表时（正常不会发生）按 0 处理，保证布局函数拿到合法输入 */
function resolveMyIndex(match: MatchView, meId: string): number {
  const myIndex = match.players.findIndex((seat) => seat.playerId === meId);
  return myIndex < 0 ? 0 : myIndex;
}

/** 座位块上除回合/计时/待摸以外的静态信息：名字、房主、托管（快照 seats） */
function plaqueStatics(
  seat: MatchView["players"][number],
  isMe: boolean,
  hostPlayerId: string,
  nicknames: ReadonlyArray<NicknameEntry>,
): { name: string; host: SeatBadge | undefined; takeover: boolean } {
  const entry = nicknames.find((item) => item.playerId === seat.playerId);
  return {
    name: isMe ? "我" : (entry?.nickname ?? "未知玩家"),
    host: hostBadge(seat.playerId, hostPlayerId),
    takeover: entry?.takeover === true,
  };
}

export default function SeatLayer({
  match,
  meId,
  hostPlayerId,
  nicknames,
  connected,
  layout,
}: SeatLayerProps) {
  // 回合计时（issue #9）：client-core 每秒更新的剩余毫秒数；null 表示不计时
  const turnRemainingMs = useRoomStore((state) => state.turnRemainingMs);
  const timerView = turnTimer(turnRemainingMs);
  const myIndex = resolveMyIndex(match, meId);
  const playerCount = match.players.length;
  const backWidth = layout.metrics.backW;
  // 只剩一张牌的玩家：座位块上显示 UNO 标记（含我；对局结束后消失，issue #13）
  const unoBadges = unoBadgeSeats(match);
  // 头像特征（issue #28）：按座位顺序逐个推导，可见特征撞车的 hue 错开
  // （GLOSSARY「头像」：各不相同），与 players 一一对应后传入 Avatar
  const avatarTraitsList = distinctAvatarTraits(
    match.players.map((seat) => seat.playerId),
  );
  return (
    <div className={styles.seatLayer}>
      {match.players.map((seat, index) => {
        const isMe = seat.playerId === meId;
        // 对手按出牌顺序落固定槽位：座位下标 → 出牌顺序（我的下家是第 0 个）
        // → seatSlots 对应项；我自己的块用左下角的固定矩形
        const order =
          (((index - myIndex - 1) % playerCount) + playerCount) % playerCount;
        const slot = layout.seatSlots[order];
        let rect: TableRect;
        let fanSlot: TableSeatSlot | undefined;
        if (isMe) {
          rect = layout.mySeat;
        } else if (slot !== undefined) {
          rect = slot.rect;
          fanSlot = slot;
        } else {
          return null;
        }
        const isCurrent = seat.playerId === match.currentPlayerId;
        const statics = plaqueStatics(seat, isMe, hostPlayerId, nicknames);
        const handCount = isMe ? match.hand.length : seat.handCount;
        const timer = connected ? timerView : undefined;
        const turnText = turnBadge(match, seat.playerId, { meId, connected });
        return (
          <Fragment key={seat.playerId}>
            {/* 牌背扇画在块后面：DOM 序在块之前（同为 absolute、z 序自动），
                块的底色盖住塞进来的根部；扇伸出块外的部分朝桌心展开 */}
            {fanSlot !== undefined && (
              <OpponentFan
                slot={fanSlot}
                rect={rect}
                count={handCount}
                backWidth={backWidth}
              />
            )}
            <SeatBlock
              rect={rect}
              arrangement={isMe || fanSlot?.side === "top" ? "row" : "column"}
              traits={avatarTraitsList[index]}
              isCurrent={isCurrent}
              isMe={isMe}
              name={statics.name}
              handCount={handCount}
              host={statics.host}
              takeover={statics.takeover}
              uno={unoBadges.has(seat.playerId)}
              turnText={turnText}
              timer={timer}
              pendingDrawCount={match.pendingDraw?.count}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
