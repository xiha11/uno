import { useState } from "react";
import { useConnectionStore } from "./connectionStore";
import { navigateToHash } from "./hashNavigate";
import { HOME_HASH } from "./router";
import { NICKNAME_MAX_LENGTH } from "./nickname";
import { useProfileStore } from "./profileStore";
import { normalizeRoomCode, ROOM_CODE_LENGTH } from "./roomCode";
import { useRoomStore } from "./roomStore";
import ConnectionStatusText from "./ConnectionStatusText";
import { roomClient } from "./unoClient";
import styles from "./App.module.css";

// 加入页：#/join/<房间码>。打开时把链接里的房间码填进输入框，沿用首页填的昵称。
// 加入提交后到有结果前禁用（在途保护）。

export default function JoinPage({ roomCode }: { roomCode: string }) {
  const status = useConnectionStore((state) => state.status);
  const nickname = useProfileStore((state) => state.nickname);
  const setNickname = useProfileStore((state) => state.setNickname);
  const error = useRoomStore((state) => state.error);
  const clearError = useRoomStore((state) => state.clearError);
  const pendingSubmit = useRoomStore((state) => state.pendingSubmit);
  const setPendingSubmit = useRoomStore((state) => state.setPendingSubmit);
  const setSoloRequested = useRoomStore((state) => state.setSoloRequested);
  // 初始值来自链接里的房间码；码变化时由 App 用 key 重挂载本页，自动填进输入框
  const [code, setCode] = useState(() => normalizeRoomCode(roomCode));

  const connected = status === "connected";
  const readyToJoin = connected && code.length === ROOM_CODE_LENGTH;

  function handleJoin() {
    if (code.length !== ROOM_CODE_LENGTH) {
      return;
    }
    clearError();
    // 走加入，取消可能残留的「单机」标记，避免第一份快照到达时误加 AI
    setSoloRequested(false);
    // 在途保护：提交后禁用，收到房间快照或错误、或连接断开时由桥接处解除
    setPendingSubmit(true);
    const trimmed = nickname.trim();
    roomClient.joinRoom(code, trimmed === "" ? undefined : trimmed);
  }

  return (
    <section className={styles.panel}>
      <ConnectionStatusText />
      <div className={styles.field}>
        <label className={styles.label} htmlFor="join-room-code">
          房间码（{ROOM_CODE_LENGTH} 位）
        </label>
        <input
          id="join-room-code"
          className={styles.input}
          value={code}
          maxLength={ROOM_CODE_LENGTH}
          placeholder="如 AB2D"
          onChange={(event) => setCode(normalizeRoomCode(event.target.value))}
        />
      </div>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="join-nickname">
          昵称（最多 {NICKNAME_MAX_LENGTH} 个字符，清空则随机分配）
        </label>
        <input
          id="join-nickname"
          className={styles.input}
          value={nickname}
          maxLength={NICKNAME_MAX_LENGTH}
          onChange={(event) => setNickname(event.target.value)}
        />
      </div>
      <button
        type="button"
        className={styles.primaryButton}
        disabled={!readyToJoin || pendingSubmit}
        onClick={handleJoin}
      >
        加入房间
      </button>
      <button
        type="button"
        className={styles.button}
        onClick={() => navigateToHash(HOME_HASH)}
      >
        返回首页
      </button>
      {error && (
        <p className={styles.error} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
