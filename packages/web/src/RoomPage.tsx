import { useEffect, useState } from "react";
import type { RoomSnapshot, RoomSeat } from "@uno/client-core";
import { copyText } from "./copyText";
import { gameName } from "./config";
import { navigateToHash } from "./hashNavigate";
import { HOME_HASH } from "./router";
import { buildJoinLink } from "./joinLink";
import { canRemoveSeat } from "./seatActions";
import { useRoomStore } from "./roomStore";
import { roomClient } from "./unoClient";
import appStyles from "./App.module.css";
import styles from "./Room.module.css";

// 大厅房间页：房间码、加入链接与复制、座位列表（按加入顺序，空位补齐到 8）、
// 当前房规（只读）、离开；房主可以移出其他座位。被拒的错误（如 not_host）在此显示，
// 清除时机沿用现有机制（路由变化、重新提交）；被踢/过期/重连清理的提示与回首页在 App 与首页。

const MAX_SEATS = 8;

const HOUSE_RULE_LABELS = [
  { key: "stacking", label: "叠加" },
  { key: "sevenZero", label: "7/0 换牌" },
  { key: "jumpIn", label: "跳牌" },
] as const;

type CopyState = "idle" | "copied" | "failed";

function seatBadges(seat: RoomSeat, room: RoomSnapshot): string[] {
  const badges: string[] = [];
  if (seat.playerId === room.hostPlayerId) {
    badges.push("房主");
  }
  if (seat.playerId === room.you.playerId) {
    badges.push("我");
  }
  if (seat.isAi) {
    badges.push("AI");
  }
  return badges;
}

export default function RoomPage() {
  const room = useRoomStore((state) => state.room);
  const error = useRoomStore((state) => state.error);
  const clearError = useRoomStore((state) => state.clearError);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    if (copyState === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (room === undefined) {
    // 直接打开 #/room 或刷新后没有房间数据：提示后回首页
    return (
      <section className={appStyles.panel}>
        <p className={appStyles.note}>你还没有进入任何房间。</p>
        <button
          type="button"
          className={appStyles.button}
          onClick={() => navigateToHash(HOME_HASH)}
        >
          回首页
        </button>
      </section>
    );
  }

  const joinLink = buildJoinLink(
    { origin: window.location.origin, pathname: window.location.pathname },
    room.roomCode,
  );

  async function handleCopyLink() {
    const succeeded = await copyText(joinLink);
    setCopyState(succeeded ? "copied" : "failed");
  }

  function handleLeave() {
    clearError();
    roomClient.leaveRoom();
    navigateToHash(HOME_HASH);
  }

  const emptySeatCount = MAX_SEATS - room.seats.length;

  return (
    <section className={appStyles.panel}>
      <p className={styles.roomCodeLabel}>{gameName}房间码</p>
      <p className={styles.roomCode}>{room.roomCode}</p>
      <div className={styles.joinLinkRow}>
        <output className={styles.joinLink}>{joinLink}</output>
        <button
          type="button"
          className={appStyles.button}
          onClick={handleCopyLink}
        >
          复制链接
        </button>
        <span className={styles.copyFeedback} aria-live="polite">
          {copyState === "copied"
            ? "已复制"
            : copyState === "failed"
              ? "复制失败，请手动复制"
              : ""}
        </span>
      </div>
      <h2 className={styles.sectionTitle}>座位</h2>
      <ul className={styles.seatList}>
        {room.seats.map((seat) => (
          <li key={seat.playerId} className={styles.seat}>
            <span className={styles.seatName}>{seat.nickname}</span>
            {seatBadges(seat, room).map((badge) => (
              <span key={badge} className={styles.badge}>
                {badge}
              </span>
            ))}
            {canRemoveSeat(room, seat) && (
              <button
                type="button"
                className={styles.removeSeatButton}
                onClick={() => roomClient.removeSeat(seat.playerId)}
              >
                移出
              </button>
            )}
          </li>
        ))}
        {Array.from({ length: emptySeatCount }, (_, index) => (
          <li
            key={`empty-${index}`}
            className={`${styles.seat} ${styles.emptySeat}`}
          >
            空座位
          </li>
        ))}
      </ul>
      <h2 className={styles.sectionTitle}>房规</h2>
      <ul className={styles.rules}>
        {HOUSE_RULE_LABELS.map(({ key, label }) => (
          <li key={key} className={styles.ruleRow}>
            <span>{label}</span>
            <span className={styles.ruleValue}>
              {room.houseRules[key] ? "开" : "关"}
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className={appStyles.primaryButton}
        onClick={handleLeave}
      >
        离开
      </button>
      {error && (
        <p className={appStyles.error} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
