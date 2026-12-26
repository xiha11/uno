import { useState } from "react";
import { useConnectionStore } from "./connectionStore";
import { navigateToHash } from "./hashNavigate";
import { NICKNAME_MAX_LENGTH } from "./nickname";
import { useProfileStore } from "./profileStore";
import { normalizeRoomCode, ROOM_CODE_LENGTH } from "./roomCode";
import { useRoomStore } from "./roomStore";
import ConnectionStatusText from "./ConnectionStatusText";
import { roomClient } from "./unoClient";
import styles from "./App.module.css";

// 首页：填昵称，建房，或输入房间码去加入页。
// 未连接（含连接中、重连中）时两个按钮都不可用；建房提交后到有结果前禁用（在途保护）。

export default function HomePage() {
  const status = useConnectionStore((state) => state.status);
  const nickname = useProfileStore((state) => state.nickname);
  const setNickname = useProfileStore((state) => state.setNickname);
  const error = useRoomStore((state) => state.error);
  const clearError = useRoomStore((state) => state.clearError);
  const kicked = useRoomStore((state) => state.kicked);
  const setKicked = useRoomStore((state) => state.setKicked);
  const roomExpired = useRoomStore((state) => state.roomExpired);
  const setRoomExpired = useRoomStore((state) => state.setRoomExpired);
  const roomLost = useRoomStore((state) => state.roomLost);
  const setRoomLost = useRoomStore((state) => state.setRoomLost);
  const pendingSubmit = useRoomStore((state) => state.pendingSubmit);
  const setPendingSubmit = useRoomStore((state) => state.setPendingSubmit);
  const [roomCodeInput, setRoomCodeInput] = useState("");

  const connected = status === "connected";
  const roomCode = normalizeRoomCode(roomCodeInput);
  const roomCodeReady = roomCode.length === ROOM_CODE_LENGTH;

  function handleCreateRoom() {
    clearError();
    setKicked(false);
    setRoomExpired(false);
    setRoomLost(false);
    // 在途保护：提交后禁用，收到房间快照或错误、或连接断开时由桥接处解除
    setPendingSubmit(true);
    const trimmed = nickname.trim();
    roomClient.createRoom(trimmed === "" ? undefined : trimmed);
  }

  function handleGoToJoin() {
    navigateToHash(`#/join/${roomCode}`);
  }

  return (
    <section className={styles.panel}>
      <ConnectionStatusText />
      <div className={styles.field}>
        <label className={styles.label} htmlFor="home-nickname">
          昵称（最多 {NICKNAME_MAX_LENGTH} 个字符，清空则随机分配）
        </label>
        <input
          id="home-nickname"
          className={styles.input}
          value={nickname}
          maxLength={NICKNAME_MAX_LENGTH}
          onChange={(event) => setNickname(event.target.value)}
        />
      </div>
      <button
        type="button"
        className={styles.primaryButton}
        disabled={!connected || pendingSubmit}
        onClick={handleCreateRoom}
      >
        建房
      </button>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="home-room-code">
          房间码（{ROOM_CODE_LENGTH} 位）
        </label>
        <input
          id="home-room-code"
          className={styles.input}
          value={roomCodeInput}
          maxLength={ROOM_CODE_LENGTH}
          placeholder="如 AB2D"
          onChange={(event) =>
            setRoomCodeInput(normalizeRoomCode(event.target.value))
          }
        />
      </div>
      <button
        type="button"
        className={styles.button}
        disabled={!connected || !roomCodeReady}
        onClick={handleGoToJoin}
      >
        加入
      </button>
      {kicked && (
        <p className={styles.error} role="alert">
          你已被房主移出房间
        </p>
      )}
      {roomExpired && (
        <p className={styles.error} role="alert">
          房间因长时间空闲已关闭
        </p>
      )}
      {roomLost && (
        <p className={styles.error} role="alert">
          连接已恢复，但你已不在房间中
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
