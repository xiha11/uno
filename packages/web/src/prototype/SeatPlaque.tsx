// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 座位牌（所有变体共用的内容件，位置与摆法由各变体决定）：
// 头像 + 昵称 + 手牌数；对手另加牌背叠（张数 = 手牌数）；回合标记（头像发光）、
// 回合计时秒数、UNO!、房主、托管中都挂在这一块上。我只显示数字。
// 尺寸吃 --proto-avatar-size / --proto-back-width / --proto-fan-width / --proto-seat-font。
import Avatar from "./Avatar";
import { CardBackFan } from "./CardBackFan";
import type { AvatarStyle, Player } from "./prototypeState";
import styles from "./SeatPlaque.module.css";

/**
 * column        竖排：牌背叠 / 头像 / 名字 / 张数（参考图形态，高框用）
 * column-tight  竖排但名字与张数同一行（顶边座位，矮框用）
 * row           牌背叠+头像 在左、文字在右（左右两边的座位，矮框用）
 */
export type SeatLayout = "column" | "column-tight" | "row";

export interface SeatPlaqueProps {
  player: Player;
  avatarStyle: AvatarStyle;
  /** 是我：不画牌背叠 */
  isMe?: boolean;
  /** 轮到这个座位：头像动画加强、显示回合计时 */
  isCurrent?: boolean;
  /** 回合计时秒数，只在 isCurrent 时显示 */
  turnSeconds?: number;
  layout?: SeatLayout;
  className?: string;
}

const LAYOUT_CLASS: Record<SeatLayout, string> = {
  column: styles.column,
  "column-tight": styles.columnTight,
  row: styles.row,
};

export default function SeatPlaque({
  player,
  avatarStyle,
  isMe = false,
  isCurrent = false,
  turnSeconds,
  layout = "column",
  className,
}: SeatPlaqueProps) {
  const showBadges = player.handCount === 1 || player.takeover || player.isHost;
  return (
    <div
      className={[
        styles.plaque,
        LAYOUT_CLASS[layout],
        isCurrent ? styles.current : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {!isMe && (
        <div className={styles.fan}>
          <CardBackFan count={player.handCount} />
        </div>
      )}
      <div className={styles.avatarWrap}>
        <Avatar
          playerId={player.id}
          nickname={player.nickname}
          style={avatarStyle}
          active={isCurrent}
        />
        {isCurrent && turnSeconds !== undefined && (
          <span
            className={styles.timer}
            aria-label={`回合计时 ${turnSeconds} 秒`}
          >
            {turnSeconds}
          </span>
        )}
      </div>
      <div className={styles.text}>
        <span className={styles.name}>{player.nickname}</span>
        <span className={styles.count}>{player.handCount} 张</span>
        {showBadges && (
          <span className={styles.badges}>
            {player.isHost && <span className={styles.host}>房主</span>}
            {player.handCount === 1 && <span className={styles.uno}>UNO!</span>}
            {player.takeover && <span className={styles.takeover}>托管中</span>}
          </span>
        )}
      </div>
    </div>
  );
}
