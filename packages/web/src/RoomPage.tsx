import { useEffect, useState } from "react";
import {
  MAX_PLAYERS,
  NOT_ENOUGH_PLAYERS_TEXT,
  type HouseRules,
} from "@uno/client-core";
import ConnectionStatusText from "./ConnectionStatusText";
import { copyText } from "./copyText";
import { gameName } from "./config";
import { navigateToHash } from "./hashNavigate";
import { HOME_HASH } from "./router";
import { buildJoinLink } from "./joinLink";
import { addAiBlocker, startMatchBlocker } from "./lobbyActions";
import { houseRuleSwitches } from "./houseRuleSwitches";
import { linkHint } from "./linkHint";
import MatchResult from "./MatchResult";
import { playUiSound } from "./soundPlayer";
import SoundToggles from "./SoundToggles";
import { canRemoveSeat } from "./seatActions";
import { seatBadges } from "./seatBadges";
import { emptyRoomView, roomPageView } from "./roomPageView";
import { useRoomStore } from "./roomStore";
import { credentialStorage, roomClient, roomStorage } from "./unoClient";
import { useMatchSounds } from "./useMatchSounds";
import { useMusic } from "./useMusic";
import { useSubmit } from "./useSubmit";
import ErrorText from "./ErrorText";
import MatchTable from "./MatchTable";
import appStyles from "./App.module.css";
import styles from "./Room.module.css";

// 房间页：大厅、对局中、结算三态按 roomPageView 二层判断（room.state 加结算数据）。
// 大厅：房间码、加入链接与复制、座位列表（按加入顺序，空位补齐到 8，托管中的
// 座位带「托管中」徽章）、三条房规的开关（各带一句话说明；只有房主能改，
// 非房主禁用，对局中不显示）、房主的「添加 AI」「开始对局」、离开；连接状态一直可见。
// 对局中：大厅信息收起，牌桌占满视口（issue #25 横屏专属）；连接状态标签与
// 「离开」收进牌桌左上角的菜单浮层（内容在这里组装），断线提示不经菜单、
// 直接显示在菜单按钮下方。
// 结算：渲染结算页（获胜者与名次）；房主点「再来一局」回到大厅（在途保护与
// 连接判定沿用现有机制），非房主显示等待提示；两种身份都能离开。
// 连接不在「已连接」时三个形态都显示一条状态提示（重连中 / 回到座位中），
// 对服务器的操作按钮此时禁用（离开是本机动作，保持可用）。
// 被拒的错误（如 not_host、not_enough_players、not_in_result）在此显示，清除时机
// 沿用现有机制（路由变化、重新提交）；对局中（match 形态）的被拒提示由牌桌
// 操作区显示、几秒自动消失（前端修复五，见 MatchTable/matchErrorHint）；
// 移出/过期/重连清理的提示与回首页在 App 与首页。

type CopyState = "idle" | "copied" | "failed";

export default function RoomPage() {
  const room = useRoomStore((state) => state.room);
  const matchEvents = useRoomStore((state) => state.matchEvents);
  const linkState = useRoomStore((state) => state.linkState);
  const turnRemainingMs = useRoomStore((state) => state.turnRemainingMs);
  const clearError = useRoomStore((state) => state.clearError);
  const pendingSubmit = useRoomStore((state) => state.pendingSubmit);
  // 链路就绪（已连接且不在「回到座位」途中）才允许对服务器操作
  const linkConnected = linkState === "connected";
  const hint = linkHint(linkState);
  const submit = useSubmit();
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    if (copyState === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setCopyState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  // 对局音效：必须在提前返回之前调用（结算时牌桌卸载也不漏胜负同批的声音）。
  // 我的 id 取自己房间的座位；座位与方向、对局视图与回合计时剩余毫秒
  // （#43 提醒音的判定输入，上一份值由 hook 自己保存）都取对局数据，
  // 对局数据未到时视图是 undefined（提醒音不产生，出牌声按对手居中处理）
  useMatchSounds(
    matchEvents,
    linkState,
    room?.you.playerId ?? "",
    room?.match === undefined
      ? undefined
      : {
          players: room.match.players,
          direction: room.match.direction,
        },
    room?.match,
    turnRemainingMs,
  );
  // 背景音乐（#46）：同样在提前返回之前；还没有房间时形态是 undefined（目标 0），
  // 大厅 / 对局形态进来后才开始下载音乐、淡入
  useMusic(room === undefined ? undefined : roomPageView(room));

  if (room === undefined) {
    // 刷新后、凭据重连有结果之前：持久化里还有房间和凭据时按「正在回到座位」
    // 显示，不误报「你还没有进入任何房间」（快照到达后本页自动有数据；
    // 找不回会经「房间丢失/过期」回首页提示）
    if (
      emptyRoomView({
        persistedRoom: roomStorage.read(),
        credential: credentialStorage.read(),
        linkState,
      }) === "resuming_seat"
    ) {
      return (
        <section className={appStyles.panel}>
          <p className={appStyles.note}>正在回到座位…</p>
        </section>
      );
    }
    // 直接打开 #/room 且没有房间数据：提示后回首页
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

  function handleLeave() {
    clearError();
    roomClient.leaveRoom();
    navigateToHash(HOME_HASH);
  }

  // 在途保护：发出后禁用，收到快照或错误、或连接断开时由 unoClient.ts 桥接处解除。
  // 按钮按下的轻「嗒」（清单 #27）在点击时立刻响（受音效开关约束），
  // 结果音仍由结算事件触发
  function handleRematch() {
    playUiSound("uiClick");
    submit(() => roomClient.rematch());
  }

  const view = roomPageView(room);

  // 连接状态提示行：非「已连接」时三个形态都显示（重连中 / 回到座位中）
  const hintLine =
    hint !== undefined ? (
      <p className={appStyles.note} role="status">
        {hint}
      </p>
    ) : undefined;

  // 对局中：大厅信息收起，牌桌占满视口（issue #25 横屏专属）。连接状态标签
  // 和「离开」收进牌桌左上角的菜单浮层（内容在这里组装、摆位归牌桌），
  // 断线提示不经菜单、直接显示在菜单按钮下方（linkHint 传入牌桌）。
  // 服务器拒绝的提示由牌桌操作区显示（前端修复五：几秒自动消失）；
  // 「对局数据尚未到达」时还没有牌桌和菜单，状态、错误与「离开」照旧
  // 显示在舞台中央。
  // 结算状态但结算数据还没到（roomPageView 兜底成对局中）时，同样显示等待提示。
  if (view === "match") {
    return (
      <section className={styles.matchView}>
        {room.match !== undefined ? (
          <MatchTable
            match={room.match}
            meId={room.you.playerId}
            hostPlayerId={room.hostPlayerId}
            nicknames={room.seats}
            events={matchEvents}
            menu={
              <>
                <ConnectionStatusText />
                <button
                  type="button"
                  className={appStyles.button}
                  onClick={handleLeave}
                >
                  离开
                </button>
              </>
            }
            linkHint={hint}
          />
        ) : (
          <>
            {hint !== undefined ? hintLine : <ConnectionStatusText />}
            <p className={appStyles.note}>对局数据尚未到达，请稍候。</p>
            <ErrorText />
            <button
              type="button"
              className={appStyles.button}
              onClick={handleLeave}
            >
              离开
            </button>
          </>
        )}
      </section>
    );
  }

  // 结算：获胜者与名次；房主点「再来一局」（未连接或提交在途时不可用），
  // 非房主显示等待提示；「离开」两种身份都有，走大厅离开的同一条路
  // （leave_room 在结算里等同离开，座位立即释放）。
  if (view === "result" && room.match?.result !== undefined) {
    return (
      <section className={styles.resultView}>
        <ConnectionStatusText />
        {hintLine}
        <MatchResult
          result={room.match.result}
          nicknames={room.seats}
          meId={room.you.playerId}
          hostPlayerId={room.hostPlayerId}
          isHost={room.you.playerId === room.hostPlayerId}
          rematchDisabled={!linkConnected || pendingSubmit}
          onRematch={handleRematch}
          onLeave={handleLeave}
        />
        <ErrorText />
      </section>
    );
  }

  const joinLink = buildJoinLink(
    { origin: window.location.origin, pathname: window.location.pathname },
    room.roomCode,
  );
  const isHost = room.you.playerId === room.hostPlayerId;
  const aiBlocker = addAiBlocker(room);
  const startBlocker = startMatchBlocker(room);
  const emptySeatCount = MAX_PLAYERS - room.seats.length;
  // 三条房规的开关：文案固定、勾选以快照为准；非房主或提交在途时禁用
  const houseRuleSwitchList = houseRuleSwitches(room, {
    pending: pendingSubmit,
  });

  async function handleCopyLink() {
    const succeeded = await copyText(joinLink);
    setCopyState(succeeded ? "copied" : "failed");
  }

  // 在途保护：发出后禁用，收到快照或错误、或连接断开时由 unoClient.ts 桥接处解除
  function handleAddAi() {
    submit(() => roomClient.addAi());
  }

  function handleStartMatch() {
    submit(() => roomClient.startMatch());
  }

  // 在途保护：发出后禁用，收到新快照或错误、或连接断开时由 unoClient.ts 桥接处解除；
  // set_house_rules 必须完整带上三条的当前值，这里只翻转切换的那一条。
  // 开关只在大厅形态渲染，函数内的 undefined 守卫只为类型收窄
  function handleHouseRuleChange(key: keyof HouseRules) {
    if (room === undefined) {
      return;
    }
    submit(() =>
      roomClient.setHouseRules({
        ...room.houseRules,
        [key]: !room.houseRules[key],
      }),
    );
  }

  // 大厅用紧凑面板（座位两列、房规一行，见 Room.module.css 的 .lobby），
  // 房间码与加入链接在顶部，整页一屏放得下（issue #19 布局整理）
  return (
    <section className={`${appStyles.panel} ${styles.lobby}`}>
      <ConnectionStatusText />
      {hintLine}
      {/* 音乐 / 音效开关（#45）：大厅一组，状态存 localStorage、刷新保留 */}
      <div className={styles.soundToggles}>
        <SoundToggles />
      </div>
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
              <span
                key={badge.text}
                className={
                  badge.disconnected
                    ? `${styles.badge} ${styles.disconnectedBadge}`
                    : styles.badge
                }
              >
                {badge.text}
              </span>
            ))}
            {canRemoveSeat(room, seat) && (
              <button
                type="button"
                className={styles.removeSeatButton}
                disabled={!linkConnected}
                onClick={() => roomClient.removeSeat(seat.playerId)}
              >
                {seat.isAi ? "移除" : "移出"}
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
        {houseRuleSwitchList.map((rule) => (
          <li key={rule.key} className={styles.ruleRow}>
            {/* 原生 checkbox：勾选状态本身可辨（不只靠颜色）；非房主、不在途
                之外的时刻禁用由 houseRuleSwitches 判断 */}
            <label className={styles.ruleToggle}>
              <input
                type="checkbox"
                checked={rule.checked}
                disabled={rule.disabled || !linkConnected}
                onChange={() => handleHouseRuleChange(rule.key)}
              />
              {rule.label}
            </label>
            <span className={styles.ruleDescription}>{rule.description}</span>
          </li>
        ))}
      </ul>
      {isHost && (
        <>
          <div className={styles.hostActions}>
            <button
              type="button"
              className={appStyles.button}
              disabled={
                aiBlocker === "room_full" || pendingSubmit || !linkConnected
              }
              onClick={handleAddAi}
            >
              添加 AI
            </button>
            <button
              type="button"
              className={appStyles.primaryButton}
              disabled={
                startBlocker !== undefined || pendingSubmit || !linkConnected
              }
              onClick={handleStartMatch}
            >
              开始对局
            </button>
          </div>
          {aiBlocker === "room_full" && (
            <p className={appStyles.note}>
              座位已满（最多 {MAX_PLAYERS} 个座位）
            </p>
          )}
          {startBlocker === "not_enough_players" && (
            <p className={appStyles.note}>{NOT_ENOUGH_PLAYERS_TEXT}</p>
          )}
        </>
      )}
      {/* 「开始对局」是大厅唯一的主按钮；离开用次要样式（issue #19 布局整理） */}
      <button type="button" className={appStyles.button} onClick={handleLeave}>
        离开
      </button>
      <ErrorText />
    </section>
  );
}
