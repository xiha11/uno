import type { MatchView } from "@uno/client-core";
import type { NicknameEntry } from "./describeEvent";
import { turnBadge } from "./matchControls";
import { useRoomStore } from "./roomStore";
import { hostBadge } from "./seatBadges";
import { unoBadgeSeats } from "./unoBadge";
import { computeSeatPositions } from "./tableSeats";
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
  // 我的座位下标不在座位列表时（正常不会发生）按 0 处理，保证布局函数拿到合法输入
  const myIndex = match.players.findIndex((seat) => seat.playerId === meId);
  const positions = computeSeatPositions(
    match.players.length,
    myIndex < 0 ? 0 : myIndex,
    match.direction,
  );
  const nicknameById = new Map(
    nicknames.map((entry) => [entry.playerId, entry.nickname]),
  );
  // 托管中的玩家（issue #17）：座位牌上显示「托管中」（真人断线由 AI 代替决策，
  // 重连后消失；快照的 seats 带标记，AI 座位恒为 false）
  const takeoverIds = new Set(
    nicknames
      .filter((entry) => entry.takeover === true)
      .map((entry) => entry.playerId),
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
        // 房主标记（本次任务）：和大厅座位列表一致的「房主」徽章；
        // 房主转移后跟最新快照走，判定见 seatBadges.hostBadge
        const host = hostBadge(seat.playerId, hostPlayerId);
        // 当前玩家的回合标记：轮到我是「轮到你出牌」，别人是「出牌中」；
        // 未连接时不显示（快照可能已过期，判定见 matchControls.turnBadge）
        const seatBadge = turnBadge(match, seat.playerId, {
          meId,
          connected,
        });
        const handCount = isMe ? match.hand.length : seat.handCount;
        const name = isMe
          ? "我"
          : (nicknameById.get(seat.playerId) ?? "未知玩家");
        return (
          <div
            key={seat.playerId}
            className={[
              styles.seat,
              isMe ? styles.mySeat : "",
              isCurrent ? styles.currentSeat : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{
              left: `${position.xPercent}%`,
              top: `${position.yPercent}%`,
            }}
          >
            <span className={styles.seatName}>{name}</span>
            <span className={styles.seatHandCount}>手牌 {handCount} 张</span>
            {/* 房主（本次任务）：与大厅一致的胶囊徽章，排在状态标记之前 */}
            {host !== undefined && (
              <span className={styles.hostBadge}>{host.text}</span>
            )}
            {/* 只剩一张牌的玩家（含我）：文字加感叹号，不只靠颜色区分（issue #13） */}
            {unoBadges.has(seat.playerId) && (
              <span className={styles.unoBadge}>UNO!</span>
            )}
            {/* 托管中（issue #17）：真人断线由 AI 代替决策；徽章样式沿用
                待摸徽章的警示配色（.drawPendingBadge） */}
            {takeoverIds.has(seat.playerId) && (
              <span className={styles.drawPendingBadge}>托管中</span>
            )}
            {isCurrent && seatBadge !== undefined && (
              <span className={styles.turnBadge}>{seatBadge}</span>
            )}
            {/* 回合计时（issue #9）：轮到玩家的剩余秒数；醒目档文字加
                「仅剩」并加粗，不只靠颜色（不计时或未连接时不渲染——
                断线期间没有新快照，继续倒数会误导） */}
            {isCurrent && connected && turnTimerView !== undefined && (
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
            {isCurrent && match.pendingDraw !== undefined && (
              <span className={styles.drawPendingBadge}>
                待摸 {match.pendingDraw.count} 张
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
