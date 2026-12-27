import type { MatchView } from "@uno/client-core";
import type { NicknameEntry } from "./describeEvent";
import { turnBadge } from "./matchControls";
import { useRoomStore } from "./roomStore";
import { hostBadge } from "./seatBadges";
import { unoBadgeSeats } from "./unoBadge";
import type { SeatPosition } from "./tableSeats";
import { computeSeatPositions, narrowSeatOrder } from "./tableSeats";
import type { TurnTimer } from "./turnTimer";
import { turnTimer } from "./turnTimer";
import styles from "./MatchTable.module.css";

// 座位层（MatchTable 拆分第二段）：围桌的座位牌（issue #19 布局整理：
// 其他玩家 + 标「我」的桌边位置），牌上带房主标记、只剩一张牌的 UNO 标记
// （issue #13）、托管中（issue #17）、「轮到你出牌 / 出牌中」的回合标记、
// 回合剩余秒数（issue #9）与 +2/+4 的待摸张数。
// 位置和徽章都在这里自算：座位位置以我的座位为正下方（computeSeatPositions），
// 昵称与托管标记来自房间快照的 seats；UNO 标记自算（拆分第一段时随
// useMatchControls 给出，拆出后归座位层）；回合计时自己订阅 store——只有
// 座位牌用这份 client-core 每秒更新的剩余毫秒数，不计时（turnDeadline 为
// null）或未连接时（没有新快照，继续倒数会误导）不显示。
// 手机竖屏（≤480px 断点，样式见 MatchTable.module.css）：窄视口里沿椭圆
// 摆开的座位牌会压住中央区文字，其他玩家的牌子改由 SeatStrip 渲染到
// 牌桌上方的条里按行排列（顺序 narrowSeatOrder，一行放不下 flex-wrap 换行，
// 断点内椭圆层里他们的牌子用 CSS 隐藏）；「我」的座位牌不动，仍在正下方。
// 两处渲染共用 SeatPlaque，牌子内容完全一致。

interface SeatLayerProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 我自己的 playerId */
  meId: string;
  /** 房主的 playerId（房间快照的 hostPlayerId）：座位牌上标记房主 */
  hostPlayerId: string;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 链路就绪（已连接且不在「回到座位」途中）：未连接时回合标记与回合计时不显示 */
  connected: boolean;
}

/** 一张座位牌要显示的内容；椭圆层（SeatLayer）与窄屏上方条（SeatStrip）共用 */
interface SeatPlaqueProps {
  /** 轮到这个座位行动：回合标记、回合计时与待摸张数只标在它上面 */
  isCurrent: boolean;
  /** 是我自己：名字固定显示「我」 */
  isMe: boolean;
  /** 座位牌名字：我是「我」，其他玩家用昵称（快照 seats 里查不到时「未知玩家」） */
  name: string;
  /** 手牌张数：我用 match.hand.length，其他玩家用快照的 handCount */
  handCount: number;
  /** 房主标记；不是房主是 undefined */
  host: ReturnType<typeof hostBadge>;
  /** 回合标记（轮到你出牌 / 出牌中）；未连接时不显示，是 undefined */
  seatBadge: string | undefined;
  /** 只剩一张牌（含我）的 UNO 标记 */
  uno: boolean;
  /** 托管中标记 */
  takeover: boolean;
  /** 回合剩余秒数视图；不计时或未连接时 undefined */
  turnTimerView: TurnTimer | undefined;
  /** +2/+4 的累计待摸张数；没有待摸回应是 undefined */
  pendingDrawCount: number | undefined;
  /** 椭圆层里的位置（百分比，computeSeatPositions 的输出）；窄屏条里不传，
      牌子由 flex 排在文档流里 */
  position?: SeatPosition;
}

function SeatPlaque({
  isMe,
  isCurrent,
  name,
  handCount,
  host,
  seatBadge,
  uno,
  takeover,
  turnTimerView,
  pendingDrawCount,
  position,
}: SeatPlaqueProps) {
  return (
    <div
      style={
        position === undefined
          ? undefined
          : { left: `${position.xPercent}%`, top: `${position.yPercent}%` }
      }
      className={[
        styles.seat,
        isMe ? styles.mySeat : "",
        isCurrent ? styles.currentSeat : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className={styles.seatName}>{name}</span>
      <span className={styles.seatHandCount}>手牌 {handCount} 张</span>
      {/* 房主（本次任务）：与大厅一致的胶囊徽章，排在状态标记之前 */}
      {host !== undefined && (
        <span className={styles.hostBadge}>{host.text}</span>
      )}
      {/* 只剩一张牌的玩家（含我）：文字加感叹号，不只靠颜色区分（issue #13） */}
      {uno && <span className={styles.unoBadge}>UNO!</span>}
      {/* 托管中（issue #17）：真人断线由 AI 代替决策；徽章样式沿用
          待摸徽章的警示配色（.drawPendingBadge） */}
      {takeover && <span className={styles.drawPendingBadge}>托管中</span>}
      {isCurrent && seatBadge !== undefined && (
        <span className={styles.turnBadge}>{seatBadge}</span>
      )}
      {/* 回合计时（issue #9）：轮到玩家的剩余秒数；醒目档文字加
          「仅剩」并加粗，不只靠颜色（不计时或未连接时不渲染——
          断线期间没有新快照，继续倒数会误导） */}
      {isCurrent && turnTimerView !== undefined && (
        <span
          className={
            turnTimerView.urgent
              ? `${styles.turnTimer} ${styles.turnTimerUrgent}`
              : styles.turnTimer
          }
        >
          {turnTimerView.label}
        </span>
      )}
      {/* +2/+4 的被迫摸牌：被指到的就是当前玩家，所有人可见（接受按钮在下方操作区，见 drawControl） */}
      {isCurrent && pendingDrawCount !== undefined && (
        <span className={styles.drawPendingBadge}>
          待摸 {pendingDrawCount} 张
        </span>
      )}
    </div>
  );
}

/** 我的座位下标；不在座位列表时（正常不会发生）按 0 处理，保证布局函数拿到合法输入 */
function resolveMyIndex(match: MatchView, meId: string): number {
  const myIndex = match.players.findIndex((seat) => seat.playerId === meId);
  return myIndex < 0 ? 0 : myIndex;
}

/** 座位牌上除回合/计时/待摸以外的静态信息：名字、房主、托管（快照 seats） */
function plaqueStatics(
  seat: MatchView["players"][number],
  isMe: boolean,
  hostPlayerId: string,
  nicknames: ReadonlyArray<NicknameEntry>,
): { name: string; host: ReturnType<typeof hostBadge>; takeover: boolean } {
  const entry = nicknames.find((item) => item.playerId === seat.playerId);
  return {
    name: isMe ? "我" : (entry?.nickname ?? "未知玩家"),
    host: hostBadge(seat.playerId, hostPlayerId),
    takeover: entry?.takeover === true,
  };
}

/** 回合标记：轮到我是「轮到你出牌」，别人是「出牌中」；未连接时不显示（快照可能已过期） */
function plaqueTurnBadge(
  match: MatchView,
  playerId: string,
  meId: string,
  connected: boolean,
): string | undefined {
  return turnBadge(match, playerId, { meId, connected });
}

export default function SeatLayer({
  match,
  meId,
  hostPlayerId,
  nicknames,
  connected,
}: SeatLayerProps) {
  // 回合计时（issue #9）：client-core 每秒更新的剩余毫秒数；null 表示不计时
  const turnRemainingMs = useRoomStore((state) => state.turnRemainingMs);
  const turnTimerView = turnTimer(turnRemainingMs);
  const myIndex = resolveMyIndex(match, meId);
  const positions = computeSeatPositions(
    match.players.length,
    myIndex,
    match.direction,
  );
  // 只剩一张牌的玩家：座位牌上显示 UNO 标记（含我；对局结束后消失，issue #13）
  const unoBadges = unoBadgeSeats(match);
  return (
    <div className={styles.seatLayer}>
      {match.players.map((seat, index) => {
        const position = positions[index];
        if (position === undefined) {
          return null;
        }
        const isMe = seat.playerId === meId;
        const isCurrent = seat.playerId === match.currentPlayerId;
        const statics = plaqueStatics(seat, isMe, hostPlayerId, nicknames);
        return (
          <SeatPlaque
            key={seat.playerId}
            position={position}
            isMe={isMe}
            isCurrent={isCurrent}
            name={statics.name}
            handCount={isMe ? match.hand.length : seat.handCount}
            host={statics.host}
            seatBadge={plaqueTurnBadge(match, seat.playerId, meId, connected)}
            uno={unoBadges.has(seat.playerId)}
            takeover={statics.takeover}
            turnTimerView={connected ? turnTimerView : undefined}
            pendingDrawCount={match.pendingDraw?.count}
          />
        );
      })}
    </div>
  );
}

/** 窄屏（≤480px 断点）牌桌上方的其他玩家座位条：按行排列，放不下换行。
    MatchTable 把它渲染在桌区前面；桌面用 CSS 隐藏（显示椭圆层的牌子），
    断点内椭圆层里其他玩家的牌子隐藏（显示这一条的）。注意这里没有
    「我」——我的座位牌始终在椭圆层正下方不动。 */
export function SeatStrip({
  match,
  meId,
  hostPlayerId,
  nicknames,
  connected,
}: SeatLayerProps) {
  const turnRemainingMs = useRoomStore((state) => state.turnRemainingMs);
  const turnTimerView = turnTimer(turnRemainingMs);
  const myIndex = resolveMyIndex(match, meId);
  const order = narrowSeatOrder(match.players.length, myIndex, match.direction);
  const unoBadges = unoBadgeSeats(match);
  return (
    <div className={styles.seatStrip}>
      {order.map((seatIndex) => {
        const seat = match.players[seatIndex];
        if (seat === undefined || seat.playerId === meId) {
          return null;
        }
        const statics = plaqueStatics(seat, false, hostPlayerId, nicknames);
        return (
          <SeatPlaque
            key={seat.playerId}
            isMe={false}
            isCurrent={seat.playerId === match.currentPlayerId}
            name={statics.name}
            handCount={seat.handCount}
            host={statics.host}
            seatBadge={plaqueTurnBadge(match, seat.playerId, meId, connected)}
            uno={unoBadges.has(seat.playerId)}
            takeover={statics.takeover}
            turnTimerView={connected ? turnTimerView : undefined}
            pendingDrawCount={match.pendingDraw?.count}
          />
        );
      })}
    </div>
  );
}
