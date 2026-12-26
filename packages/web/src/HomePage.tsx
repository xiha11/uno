import { useState } from "react";
import { useConnectionStore } from "./connectionStore";
import { kickMessage } from "./kickMessage";
import { navigateToHash } from "./hashNavigate";
import { NICKNAME_MAX_LENGTH } from "./nickname";
import { useProfileStore } from "./profileStore";
import { normalizeRoomCode, ROOM_CODE_LENGTH } from "./roomCode";
import { useRoomStore } from "./roomStore";
import { advanceSoloFlow } from "./soloFlow";
import ConnectionStatusText from "./ConnectionStatusText";
import ErrorText from "./ErrorText";
import { roomClient } from "./unoClient";
import { useSubmit } from "./useSubmit";
import styles from "./App.module.css";

// 首页：填昵称，单机（建房加 1 个 AI 并立刻开局），建房，或输入房间码去加入页。
// 未连接（含连接中、重连中）时三个入口都不可用；提交后到有结果前禁用（在途保护）。

export default function HomePage() {
  const status = useConnectionStore((state) => state.status);
  const nickname = useProfileStore((state) => state.nickname);
  const setNickname = useProfileStore((state) => state.setNickname);
  const kicked = useRoomStore((state) => state.kicked);
  const setKicked = useRoomStore((state) => state.setKicked);
  const roomExpired = useRoomStore((state) => state.roomExpired);
  const setRoomExpired = useRoomStore((state) => state.setRoomExpired);
  const roomLost = useRoomStore((state) => state.roomLost);
  const setRoomLost = useRoomStore((state) => state.setRoomLost);
  const pendingSubmit = useRoomStore((state) => state.pendingSubmit);
  const setSoloStep = useRoomStore((state) => state.setSoloStep);
  const submit = useSubmit();
  const [roomCodeInput, setRoomCodeInput] = useState("");

  const connected = status === "connected";
  const roomCode = normalizeRoomCode(roomCodeInput);
  const roomCodeReady = roomCode.length === ROOM_CODE_LENGTH;

  function handleCreateRoom() {
    setKicked(undefined);
    setRoomExpired(false);
    setRoomLost(false);
    // 走普通建房（玩家自己调整 AI 数量与开局时机），取消可能残留的「单机」流程
    setSoloStep("idle");
    // 昵称原样发出：服务器会剔除危险字符并去首尾空白，全空白时用随机昵称
    submit(() => roomClient.createRoom(nickname));
  }

  // 「单机」（规格第 19 行：1 名真人加 1 到 7 个 AI，立刻开局）：点一下就
  // 连续完成建房、加 1 个 AI、开始对局。三步由 unoClient.ts 的桥接按
  // soloFlow 状态机推进——每步等上一步的快照再发下一条；在途保护覆盖全程。
  function handleSolo() {
    setKicked(undefined);
    setRoomExpired(false);
    setRoomLost(false);
    const { step, action } = advanceSoloFlow("idle", { kind: "start" });
    setSoloStep(step);
    submit(() => {
      if (action === "create_room") {
        roomClient.createRoom(nickname);
      }
    });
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
        onClick={handleSolo}
      >
        单机
      </button>
      <button
        type="button"
        className={styles.button}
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
          {kickMessage(kicked)}
        </p>
      )}
      {roomExpired && (
        <p className={styles.error} role="alert">
          房间因长时间空闲已关闭
        </p>
      )}
      {roomLost && (
        <p className={styles.error} role="alert">
          网络已重新连上，但你已不在房间中
        </p>
      )}
      <ErrorText />
    </section>
  );
}
