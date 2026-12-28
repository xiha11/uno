// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=B
// 变体 B「紧凑版」专用座位条：细横条（高 32–44px），头像 + 昵称 + 手牌数并排；
// 对手在条内放「牌背薄叠」（张数 = 手牌数，步进随张数自动变小，只露窄边）。
// 回合标记 = 条描边高亮 + 头像发光；回合计时是头像左上角的小圆徽章；
// 房主 / UNO! / 托管中是条右上角的小徽标。
// 不复用 SeatPlaque：它的三种摆法（column / column-tight / row）都放不进细横条。
import Avatar from "./Avatar";
import CardBack from "./CardBack";
import type { AvatarStyle, Player } from "./prototypeState";
import styles from "./VariantB.module.css";

export interface VariantBSeatProps {
  player: Player;
  avatarStyle: AvatarStyle;
  /** 是我：不画牌背薄叠 */
  isMe?: boolean;
  /** 轮到这个座位：条描边高亮、头像发光、显示回合计时 */
  isCurrent?: boolean;
  /** 回合计时秒数，只在 isCurrent 时显示 */
  turnSeconds?: number;
  /** 条宽（px） */
  width: number;
  /** 牌背薄叠容器的总宽（px） */
  stackWidth?: number;
  /** 单张牌背宽（px） */
  backWidth?: number;
}

/** 牌背薄叠的步进：张数少时最宽 5px，张数多时压到最小 1.5px 只露窄边 */
const STACK_STEP_MAX = 5;
const STACK_STEP_MIN = 1.5;

function BackStack({
  count,
  width,
  backWidth,
}: {
  count: number;
  width: number;
  backWidth: number;
}) {
  const n = Math.max(1, Math.round(count));
  const step =
    n > 1
      ? Math.max(
          STACK_STEP_MIN,
          Math.min(STACK_STEP_MAX, (width - backWidth) / (n - 1)),
        )
      : 0;
  return (
    <span className={styles.stack} style={{ width }} aria-hidden="true">
      {Array.from({ length: n }, (_, index) => (
        <CardBack
          key={index}
          className={styles.stackBack}
          style={{ left: index * step, zIndex: index + 1 }}
        />
      ))}
    </span>
  );
}

/** 右上角小徽标：UNO! / 托管中 / 房主（一个座位最多挂一个） */
function badgeOf(player: Player): { key: string; label: string } | undefined {
  if (player.handCount === 1) {
    return { key: "uno", label: "UNO!" };
  }
  if (player.takeover) {
    return { key: "takeover", label: "托管中" };
  }
  if (player.isHost) {
    return { key: "host", label: "房主" };
  }
  return undefined;
}

const BADGE_CLASS: Record<string, string> = {
  uno: styles.pillUno,
  takeover: styles.pillTakeover,
  host: styles.pillHost,
};

export default function VariantBSeat({
  player,
  avatarStyle,
  isMe = false,
  isCurrent = false,
  turnSeconds,
  width,
  stackWidth = 0,
  backWidth = 0,
}: VariantBSeatProps) {
  const badge = badgeOf(player);
  return (
    <div
      className={isCurrent ? `${styles.bar} ${styles.barCurrent}` : styles.bar}
      style={{ width }}
      aria-label={`${
        isCurrent ? "轮到 " : ""
      }${player.nickname}，手牌 ${player.handCount} 张`}
    >
      <span className={styles.avatarWrap}>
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
      </span>
      <span className={styles.name}>{player.nickname}</span>
      <span className={styles.count}>{player.handCount} 张</span>
      {!isMe && backWidth > 0 && stackWidth > 0 && (
        <BackStack
          count={player.handCount}
          width={stackWidth}
          backWidth={backWidth}
        />
      )}
      {badge !== undefined && (
        <span className={`${styles.pill} ${BADGE_CLASS[badge.key]}`}>
          {badge.label}
        </span>
      )}
    </div>
  );
}
