// 原型（一次性代码，不进 main）：变体 A 专用的座位块（SeatPlaque 的摆法不够用，A 自己拼）。
// 两种摆法：row（头像在左、右边三行：顶部座位 / 我）、column（头像在上、下面三行：左右座位）。
// 三行固定是：昵称 / 手牌数 / 徽章（房主、托管中、UNO! 可并排）；没有徽章时第三行留空占位，
// 块的高度不随内容变。顶部对手块宽度也固定（放得下徽章并排，不随徽章变）；我的座位块按内容取宽。
// 回合计时徽章挂在头像左上角；isMe 时改放到第三行（回合计时秒数）。
// 对手的牌背扇（children）塞在块朝桌心那一侧的后面（z-index: -1），定位见 OpponentBacks。
// 尺寸吃根上的 --proto-avatar-size / --proto-seat-* 变量（VariantA 内联给出）。
import type { ReactNode } from "react";
import Avatar from "./Avatar";
import type { AvatarStyle, Player } from "./prototypeState";
import { seatBadges } from "./seatMetrics";
import styles from "./SeatBlock.module.css";

export type SeatBlockLayout = "row" | "column";

export interface SeatBlockProps {
  player: Player;
  avatarStyle: AvatarStyle;
  layout: SeatBlockLayout;
  /** 是我：第三行放回合计时秒数，不挂徽章 */
  isMe?: boolean;
  /** 轮到这个座位：头像动画加强、显示回合计时 */
  isCurrent?: boolean;
  /** 回合计时秒数，只在 isCurrent 时显示 */
  turnSeconds?: number;
  className?: string;
  children?: ReactNode;
}

const BADGE_CLASS: Record<string, string> = {
  房主: styles.host,
  托管中: styles.takeover,
  "UNO!": styles.uno,
};

export default function SeatBlock({
  player,
  avatarStyle,
  layout,
  isMe = false,
  isCurrent = false,
  turnSeconds,
  className,
  children,
}: SeatBlockProps) {
  const showTimer = isCurrent && turnSeconds !== undefined;
  return (
    <div
      className={[
        styles.block,
        layout === "row" ? styles.row : styles.column,
        isMe ? styles.me : "",
        isCurrent ? styles.current : "",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
      <div className={styles.avatarWrap}>
        <Avatar
          playerId={player.id}
          nickname={player.nickname}
          style={avatarStyle}
          active={isCurrent}
        />
        {showTimer && !isMe && (
          <span
            className={styles.timer}
            aria-label={`回合计时 ${turnSeconds} 秒`}
          >
            {turnSeconds}
          </span>
        )}
      </div>
      <div className={styles.text}>
        <span className={`${styles.line} ${styles.name}`}>
          {player.nickname}
        </span>
        <span className={`${styles.line} ${styles.count}`}>
          {player.handCount} 张
        </span>
        <span className={styles.line}>
          {isMe
            ? showTimer && (
                <span
                  className={styles.timerInline}
                  aria-label={`回合计时 ${turnSeconds} 秒`}
                >
                  {turnSeconds}
                </span>
              )
            : seatBadges(player).map((badge) => (
                <span key={badge} className={BADGE_CLASS[badge]}>
                  {badge}
                </span>
              ))}
        </span>
      </div>
    </div>
  );
}
