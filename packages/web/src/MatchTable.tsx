import { useEffect, useRef, useState } from "react";
import type { Color, MatchEvent, MatchView } from "@uno/client-core";
import CardFace from "./CardFace";
import { computeSeatPositions } from "./tableSeats";
import RecentActions from "./RecentActions";
import type { NicknameEntry } from "./describeEvent";
import { handCardStates, matchControls } from "./matchControls";
import { useConnectionStore } from "./connectionStore";
import { roomClient } from "./unoClient";
import appStyles from "./App.module.css";
import styles from "./MatchTable.module.css";

// 牌桌组件（issue #6 展示 + issue #7 操作）：一份对局视图 + 我的操作。
// 结构：顶部最近动作提示（可选）、围桌的座位（其他玩家 + 标「我」的桌边位置）、
// 中央信息区、我的操作区（摸牌 / 打出摸到的牌 / 保留，按阶段出现）、底部我的手牌。
// 能出的牌高亮、不能出的变暗；点手牌出牌；本地提示（还没轮到你、这张牌不能出）
// 短暂显示，服务器拒绝（illegal_action）走房间页的错误区块。
// 未连接时所有对局操作不可用；回合计时、动画留给之后的任务。

interface MatchTableProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 我自己的 playerId */
  meId: string;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 对局事件（快照附带，按发生顺序）；不传就不显示最近动作提示 */
  events?: ReadonlyArray<MatchEvent>;
}

// 颜色中文名（界面文案；与 cardFaceLabel 里的映射一致，那边面向读屏标签，暂不互相依赖）
const COLOR_NAMES: Record<Color, string> = {
  red: "红色",
  yellow: "黄色",
  green: "绿色",
  blue: "蓝色",
};

// 当前颜色的形状标记：与卡面一致的四色形状（红=三角、黄=圆、绿=方、蓝=五角星），
// 灰度下只凭形状可辨。这是界面标记，不是牌面，形状路径独立放在这里。
function CurrentColorShape({ color }: { color: Color }) {
  switch (color) {
    case "red":
      return (
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <path d="M50 9 L92 85 L8 85 Z" fill="currentColor" />
        </svg>
      );
    case "yellow":
      return (
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <circle cx="50" cy="50" r="41" fill="currentColor" />
        </svg>
      );
    case "green":
      return (
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <rect
            x="11"
            y="11"
            width="78"
            height="78"
            rx="10"
            fill="currentColor"
          />
        </svg>
      );
    case "blue":
      return (
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <path
            d="M50 8 L60 38.2 L91.8 38.4 L66.2 57.3 L75.9 87.6 L50 69 L24.1 87.6 L33.8 57.3 L8.2 38.4 L40 38.2 Z"
            fill="currentColor"
          />
        </svg>
      );
  }
}

// 出牌方向箭头：forward 的弧沿屏幕绕行方向画（sweep=1），backward 相反（sweep=0），
// 两条弧绕行方向相反、箭头落点分别在左、右侧，配合文字可辨。
// emphasized：方向刚反转时的短暂强调（只用 CSS 过渡，正式动画是之后的任务）。
function DirectionArrow({
  forward,
  emphasized,
}: {
  forward: boolean;
  emphasized?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      className={
        emphasized
          ? `${styles.directionArrow} ${styles.directionArrowEmphasized}`
          : styles.directionArrow
      }
      aria-hidden="true"
      focusable="false"
    >
      {forward ? (
        <>
          {/* 顶 → 右 → 底 → 左，缺右上 90°，箭头指向行进切线（向上） */}
          <path
            d="M 50 10 A 40 40 0 1 1 10 50"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
          />
          <path d="M 4 62 L 10 36 L 22 56 Z" fill="currentColor" />
        </>
      ) : (
        <>
          {/* 顶 → 左 → 底 → 右，缺右上 90°，箭头落点在右侧 */}
          <path
            d="M 50 10 A 40 40 0 1 0 90 50"
            fill="none"
            stroke="currentColor"
            strokeWidth="10"
          />
          <path d="M 78 56 L 90 36 L 96 62 Z" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export default function MatchTable({
  match,
  meId,
  nicknames,
  events,
}: MatchTableProps) {
  const status = useConnectionStore((state) => state.status);
  const connected = status === "connected";
  const cardStates = handCardStates(match, meId);
  const controls = matchControls(match, meId);
  // 本地操作提示：点不能出的牌、没轮到等，短暂显示后自动消失
  const [hint, setHint] = useState<string | undefined>(undefined);
  // 方向反转的短暂强调：direction 变化时亮起 1.5 秒后回落（CSS 过渡，见样式注释）
  const [directionEmphasized, setDirectionEmphasized] = useState(false);
  const previousDirection = useRef(match.direction);

  useEffect(() => {
    if (hint === undefined) {
      return;
    }
    const timer = window.setTimeout(() => setHint(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  useEffect(() => {
    if (previousDirection.current === match.direction) {
      return;
    }
    previousDirection.current = match.direction;
    setDirectionEmphasized(true);
    const timer = window.setTimeout(() => setDirectionEmphasized(false), 1500);
    return () => window.clearTimeout(timer);
  }, [match.direction]);

  function showHint(text: string): void {
    setHint(text);
  }

  function clearHint(): void {
    setHint(undefined);
  }

  // 点手牌：点可出的牌出牌（等待出摸到的牌阶段点摸到的那张走 play_drawn）；
  // 点不能出的牌不发消息只提示；未连接时点击不可用
  function handleCardClick(cardId: string): void {
    if (!connected) {
      return;
    }
    if (match.currentPlayerId !== meId) {
      showHint("还没轮到你");
      return;
    }
    if (cardStates.get(cardId) !== "playable") {
      showHint("这张牌现在不能出");
      return;
    }
    clearHint();
    if (match.phase === "awaiting_play_drawn") {
      roomClient.playDrawn(cardId);
    } else {
      roomClient.play(cardId);
    }
  }

  const nicknameById = new Map(
    nicknames.map((entry) => [entry.playerId, entry.nickname]),
  );
  // 当前颜色是 null 表示有人在选颜色（万能牌/+4 已打出、颜色未定），界面显示「待选择」
  const currentColor = match.currentColor;
  // 我的座位下标不在座位列表时（正常不会发生）按 0 处理，保证布局函数拿到合法输入
  const myIndex = match.players.findIndex((seat) => seat.playerId === meId);
  const positions = computeSeatPositions(
    match.players.length,
    myIndex < 0 ? 0 : myIndex,
    match.direction,
  );

  return (
    <section className={styles.matchTable} aria-label="牌桌">
      {events !== undefined && (
        <RecentActions events={events} nicknames={nicknames} meId={meId} />
      )}
      <div className={styles.table}>
        <div className={styles.seatLayer}>
          {match.players.map((seat, index) => {
            const position = positions[index];
            if (position === undefined) {
              return null;
            }
            const isMe = seat.playerId === meId;
            const isCurrent = seat.playerId === match.currentPlayerId;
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
                <span className={styles.seatHandCount}>
                  手牌 {handCount} 张
                </span>
                {isCurrent && (
                  <span className={styles.turnBadge}>
                    {isMe ? "轮到你出牌" : "出牌中"}
                  </span>
                )}
                {/* +2/+4 的被迫摸牌：被指到的就是当前玩家，所有人可见（本段只展示，接受按钮是之后的任务） */}
                {isCurrent && match.pendingDraw !== undefined && (
                  <span className={styles.drawPendingBadge}>
                    待摸 {match.pendingDraw.count} 张
                  </span>
                )}
              </div>
            );
          })}
        </div>

        <div className={styles.center}>
          <div className={styles.pile}>
            <CardFace
              card={match.discardTop}
              size="discard"
              chosenColor={currentColor ?? undefined}
            />
            <p className={styles.pileLabel}>弃牌堆</p>
          </div>
          <div className={styles.pile}>
            <div className={styles.drawPileBack} aria-hidden="true" />
            <p className={styles.pileLabel}>
              摸牌堆 <strong>{match.drawPileCount}</strong> 张
            </p>
          </div>
          <div className={styles.centerInfo}>
            {currentColor === null ? (
              <p className={styles.infoText}>当前颜色：待选择</p>
            ) : (
              <>
                <div
                  className={[
                    styles.currentColor,
                    styles[`currentColor_${currentColor}`],
                  ].join(" ")}
                >
                  <CurrentColorShape color={currentColor} />
                </div>
                <p className={styles.infoText}>
                  当前颜色：{COLOR_NAMES[currentColor]}
                </p>
              </>
            )}
            <DirectionArrow
              forward={match.direction === "forward"}
              emphasized={directionEmphasized}
            />
            <p className={styles.infoText}>
              出牌方向：
              {match.direction === "forward" ? "正向" : "反向"}
            </p>
            {/* 被迫摸牌（+2/+4 结算中），所有人可见；与座位牌上的徽章一致 */}
            {match.pendingDraw !== undefined && (
              <p className={styles.pendingDrawText}>
                待摸 <strong>{match.pendingDraw.count}</strong> 张
              </p>
            )}
          </div>
        </div>
      </div>

      {/* 我的操作区：按阶段出现（摸一张 / 打出这张牌 + 保留），未连接时禁用 */}
      {(controls.kind === "draw" || controls.kind === "play_drawn") && (
        <div className={styles.actionRow}>
          {controls.kind === "draw" && (
            <button
              type="button"
              className={appStyles.primaryButton}
              disabled={!connected}
              onClick={() => {
                clearHint();
                roomClient.draw();
              }}
            >
              摸一张
            </button>
          )}
          {controls.kind === "play_drawn" && (
            <>
              <span className={styles.actionLabel}>刚摸到的牌能出</span>
              <button
                type="button"
                className={appStyles.primaryButton}
                disabled={!connected}
                onClick={() => {
                  clearHint();
                  roomClient.playDrawn(controls.drawnCard.id);
                }}
              >
                打出这张牌
              </button>
              <button
                type="button"
                className={appStyles.button}
                disabled={!connected}
                onClick={() => {
                  clearHint();
                  roomClient.keepDrawn();
                }}
              >
                保留
              </button>
            </>
          )}
        </div>
      )}
      {/* 本地操作提示的固定占位：内容变化时读屏播报（aria-live="polite"） */}
      <p className={styles.actionHint} aria-live="polite">
        {hint ?? ""}
      </p>
      {/* 我的手牌：按 match.hand 的顺序（服务器已排好）一行排开；
          能出的 playable、不能出的 dimmed，点牌出牌（见 handleCardClick） */}
      <div className={styles.handRow}>
        {match.hand.map((card) => (
          <button
            key={card.id}
            type="button"
            className={styles.handCardButton}
            onClick={() => handleCardClick(card.id)}
          >
            <CardFace
              card={card}
              size="hand"
              state={cardStates.get(card.id) ?? "normal"}
            />
          </button>
        ))}
      </div>
    </section>
  );
}
