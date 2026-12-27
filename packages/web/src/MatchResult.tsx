import type { MatchOutcome } from "@uno/client-core";
import { nicknameOf, type NicknameEntry } from "./describeEvent";
import { sortRankings } from "./matchRankings";
import { hostBadge } from "./seatBadges";
import appStyles from "./App.module.css";
import styles from "./MatchResult.module.css";

// 结算页（issue #7 / #19）：对局结束后显示获胜者和名次。
// 名次只给昵称和剩余张数，不显示任何手牌内容（规格 #91）；
// 标题行与名次行上房主带和大厅一致的「房主」徽章（判定见 seatBadges.hostBadge）。
// 「再来一局」只有房主能点（服务器还会再校验一次）；非房主看到等待提示。
// 按钮的可用性由房间页传入（在途保护、连接状态），这里只负责展示。

interface MatchResultProps {
  /** 对局结算数据，即 room.match.result（获胜者与全部玩家的名次） */
  result: MatchOutcome;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 我自己的 playerId，决定获胜者行的「你 / 昵称」 */
  meId: string;
  /** 房主的 playerId（房间快照的 hostPlayerId）：名次行上标记房主 */
  hostPlayerId: string;
  /** 我是不是房主（room.you.playerId === room.hostPlayerId） */
  isHost: boolean;
  /** 「再来一局」不可用（提交在途或未连接）；undefined 表示可用 */
  rematchDisabled?: boolean;
  /** 房主点「再来一局」 */
  onRematch: () => void;
  /** 点「离开」 */
  onLeave: () => void;
}

export default function MatchResult({
  result,
  nicknames,
  meId,
  hostPlayerId,
  isHost,
  rematchDisabled,
  onRematch,
  onLeave,
}: MatchResultProps) {
  // 服务器名次按张数升序、并列按座位序；再排一次兜底，协议是宽松解码。
  const sorted = sortRankings(result.rankings);
  const others = sorted.filter((entry) => entry.playerId !== result.winnerId);
  // 名次按全体排序里的位置算：获胜者是第 1 名，其余顺延（并列张数按座位先后）。
  const rankOf = (playerId: string): number =>
    sorted.findIndex((entry) => entry.playerId === playerId) + 1;

  return (
    <section className={styles.resultPanel} aria-label="结算">
      {/* 房主获胜时标题旁也带「房主」徽章（与名次行同一份判定 seatBadges.hostBadge） */}
      <h2 className={styles.winnerText}>
        {meId === result.winnerId
          ? "你获胜了"
          : `${nicknameOf(result.winnerId, nicknames)} 获胜`}
        {hostBadge(result.winnerId, hostPlayerId) !== undefined && (
          <>
            {" "}
            <span className={styles.hostBadge}>房主</span>
          </>
        )}
      </h2>
      {others.length > 0 && (
        <ul className={styles.rankList}>
          {others.map((entry) => (
            <li key={entry.playerId} className={styles.rankRow}>
              <span className={styles.rankPosition}>
                第 {rankOf(entry.playerId)} 名
              </span>
              <span className={styles.rankName}>
                {nicknameOf(entry.playerId, nicknames)}
              </span>
              {hostBadge(entry.playerId, hostPlayerId) !== undefined && (
                <span className={styles.hostBadge}>房主</span>
              )}
              <span className={styles.rankHandCount}>
                剩余 {entry.handCount} 张
              </span>
            </li>
          ))}
        </ul>
      )}
      {isHost ? (
        <button
          type="button"
          className={appStyles.primaryButton}
          disabled={rematchDisabled}
          onClick={onRematch}
        >
          再来一局
        </button>
      ) : (
        <p className={appStyles.note}>等待房主再来一局</p>
      )}
      <button type="button" className={appStyles.button} onClick={onLeave}>
        离开
      </button>
    </section>
  );
}
