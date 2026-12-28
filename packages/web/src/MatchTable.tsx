import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { MatchEvent, MatchView } from "@uno/client-core";
import ActionArea from "./ActionArea";
import CenterTable from "./CenterTable";
import HandRow from "./HandRow";
import RecentActions from "./RecentActions";
import SeatLayer from "./SeatLayer";
import SoundToggles from "./SoundToggles";
import type { NicknameEntry } from "./describeEvent";
import { playUiSound } from "./soundPlayer";
import { rectStyle, tableLayout, type TableFrame } from "./tableLayout";
import { useMatchAnimations } from "./useMatchAnimations";
import { useMatchControls } from "./useMatchControls";
import { useRoomStore } from "./roomStore";
import { roomClient } from "./unoClient";
import styles from "./MatchTable.module.css";

// 牌桌组件（issue #6 展示 + issue #7/#10/#11 操作 + issue #13 展示项 + #25 横屏骨架）：
// 一份对局视图 + 我的操作。
// 结构（issue #25 横屏牌桌骨架）：整张牌桌占满视口、页面不滚动，位置只由
// tableLayout（纯函数）决定——ResizeObserver 量牌桌框的尺寸，量到后算出
// 各区域的矩形：左上角菜单按钮（点开浮层：连接状态 + 离开，内容归房间页）、
// 菜单按钮下方最近动作区域（最多 2 行，断线提示不用点开菜单就能看到）、
// 三条边的对手座位槽与左下角我的座位块、中央方向环与弃牌堆、摸牌堆、
// 底部手牌与浮在手牌上方的操作区。头像、行高、字号、牌宽这类数值经 CSS
// 变量下发到牌桌根元素，各区域按布局内联摆位（#28/#29/#30 逐个重做样子）。
// 首帧量不到尺寸（或框极小）时只渲染空壳，量到后再摆出来。
// 层级参考原型：座位、菜单、最近动作 1；环和摸牌堆 2；手牌和我的座位块 3；
// 操作区 4；弹层最高（菜单浮层、选色 / 换牌对象弹层）。
// 能出的牌高亮、不能出的变暗；点手牌出牌；本地提示（还没轮到你、这张牌不能出）
// 短暂显示；服务器拒绝（illegal_action）同样显示在操作区的提示占位里
// （前端修复五：几秒后自动消失，判定见 matchErrorHint）。
// 叠加房规（issue #14）：等待摸牌回应阶段能接的 +2/+4 同样高亮可点（走 stack
// 消息），接不上（顶牌 +4、手里只有 +2）时在操作区说明原因；房规关闭时
// 不出任何叠加相关的界面。
// 响应窗口（issue #16 跳牌）：窗口里能跳的牌同样高亮可点（跳牌就是普通
// play 消息），操作区显示窗口等待提示；有 UNO 要报的响应窗口（issue #13）
// 在同一操作区给出「UNO!」「抓 UNO」按钮。
// 动画只用 CSS：对局开始手牌飞入（match_started）、弃牌堆顶新牌滑入（played，
// 方向 = 出牌者座位所在的边）、方向环翻转（direction_reversed），都由
// 快照附带的事件触发；动画期间操作照常可用。
// 未连接时所有对局操作不可用：快照可能已过期（服务器可能已把回合交给托管 AI），
// 手牌一律按不可出的样式显示（不高亮），「轮到你出牌」的回合标记、响应窗口
// 提示与回合计时都不显示，让位给菜单按钮下方的断线提示（判定见 matchControls）。
// 回合计时（issue #9）：轮到的玩家座位块上显示剩余秒数，client-core 每秒更新
// 一次（经时钟同步），剩 10 秒以内换醒目样式；不计时（turnDeadline 为 null）
// 或未连接时（没有新快照，继续倒数会误导）不显示。

interface MatchTableProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 我自己的 playerId */
  meId: string;
  /** 房主的 playerId（房间快照的 hostPlayerId）：座位块上标记房主 */
  hostPlayerId: string;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 对局事件（快照附带，按发生顺序）；不传就不显示最近动作提示 */
  events?: ReadonlyArray<MatchEvent>;
  /** 菜单浮层的内容（连接状态标签 + 「离开」按钮）：内容归房间页，摆位在这里 */
  menu?: ReactNode;
  /** 断线提示（连接状态文案，role="status"）：不用点开菜单就能看到，
      显示在菜单按钮下方、最近动作上方 */
  linkHint?: string;
}

/** 框尺寸量不到（首帧）或极小时只渲染空壳：0×0 的框摆不出任何区域 */
const MIN_FRAME = 50;

/** 量不到尺寸时用来算布局的退化框：座位落哪条边与框尺寸无关，动画要用 */
const DEGENERATE_FRAME: TableFrame = { width: 0, height: 0 };

export default function MatchTable({
  match,
  meId,
  hostPlayerId,
  nicknames,
  events,
  menu,
  linkHint,
}: MatchTableProps) {
  // 链路就绪（已连接且不在「回到座位」途中）才允许对局操作；断线提示在菜单下方
  const connected = useRoomStore((state) => state.linkState) === "connected";
  // 叠加房规（issue #14）：开关来自房间快照的 houseRules（视图里没有这份信息），
  // 关闭时手牌高亮与提示都不出现叠加相关的内容
  const stacking = useRoomStore(
    (state) => state.room?.houseRules.stacking === true,
  );
  const {
    cardStates,
    controls,
    choosingColor,
    swapTargets,
    choosingSwap,
    drawControl,
    stackHint,
    challenge,
    challengeNote,
    callUno,
    catchUno,
    windowHint,
  } = useMatchControls(match, meId, { stacking, connected });
  // 本地操作提示：点不能出的牌、没轮到等，短暂显示后自动消失。
  // 状态留在父级：手牌（点不能出的牌）和操作区（占位渲染）共用；
  // 服务器拒绝的提示由操作区自己订阅 store（见 ActionArea）
  const [hint, setHint] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (hint === undefined) {
      return;
    }
    const timer = window.setTimeout(() => setHint(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  // 牌桌框尺寸：ResizeObserver 量牌桌根元素（占满视口，随窗口缩放跟着变）
  const rootRef = useRef<HTMLElement | null>(null);
  const [frame, setFrame] = useState<TableFrame>({ width: 0, height: 0 });
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect !== undefined) {
        setFrame({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const frameReady = frame.width >= MIN_FRAME && frame.height >= MIN_FRAME;

  // 布局只由框尺寸、对手数与出牌方向决定；座位落哪条边与框尺寸无关，
  // 量不到尺寸的帧用 0×0 的退化框算（空壳帧也要给动画正确的座位边）
  const layout = tableLayout(
    frameReady ? frame : DEGENERATE_FRAME,
    Math.max(0, match.players.length - 1),
    match.direction,
  );
  const { metrics } = layout;

  // 动画（issue #19）：发牌、出牌滑入、方向翻转、离场占位的状态和 effect
  // 都在 useMatchAnimations（拆分第一段）；hook 内部事件分发的 effect 仍声明
  // 在「记上一份手牌」的 effect 之前（那边要用旧的这份手牌）
  const { dealing, playedEpoch, playedFrom, flipEpoch, leavingCard, drawnFly } =
    useMatchAnimations(match, events, meId, layout);

  // 菜单浮层：点按钮开合，点外面或 Esc 关掉
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    function handlePointerDown(event: PointerEvent): void {
      const menuRoot = menuRef.current;
      if (
        menuRoot !== null &&
        event.target instanceof Node &&
        !menuRoot.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen]);

  function showHint(text: string): void {
    setHint(text);
  }

  function clearHint(): void {
    setHint(undefined);
  }

  // 点手牌：点可出的牌出牌（等待出摸到的牌阶段点摸到的那张走 play_drawn；
  // 等待摸牌回应阶段点能接的牌走 stack，issue #14 叠加）；
  // 响应窗口里点能跳的牌也走普通出牌路径（issue #16，服务器按窗口校验）；
  // 点不能出的牌不发消息只提示；选色 / 选换牌对象弹层出现期间手牌已禁用，
  // 这里再挡一层；未连接时手牌不可点（不跳牌、不发消息）
  function handleCardClick(cardId: string): void {
    if (!connected || choosingColor || choosingSwap) {
      return;
    }
    if (cardStates.get(cardId) === "playable") {
      clearHint();
      if (match.phase === "awaiting_play_drawn") {
        roomClient.submit({ type: "play_drawn", cardId });
      } else if (match.phase === "awaiting_draw_response") {
        roomClient.submit({ type: "stack", cardId });
      } else {
        roomClient.submit({ type: "play", cardId });
      }
      return;
    }
    if (match.currentPlayerId !== meId) {
      // 本机提示的界面音（清单 #28）：低沉的「嗡」，不发消息给服务器；
      // 出牌相关的声音仍一律等服务器事件（出牌提交处不加任何声音）
      playUiSound("uiDenied");
      showHint("还没轮到你");
      return;
    }
    playUiSound("uiDenied");
    showHint("这张牌现在不能出");
  }

  // 头像、行高、字号、牌宽这类数值（tableLayout.metrics）经 CSS 变量下发，
  // 各区域的样式按变量取值（#28/#29/#30 的内容重做也吃同一组变量）
  const rootStyle = {
    "--uno-avatar-size": `${metrics.avatar}px`,
    "--uno-seat-line": `${metrics.seatLine}px`,
    "--uno-back-width": `${metrics.backW}px`,
    "--uno-card-width-discard": `${metrics.discardW}px`,
    "--uno-card-width-hand": `${metrics.handCardW}px`,
    "--uno-table-font-small": `${metrics.smallFont}px`,
    "--uno-table-font-hint": `${metrics.hintFont}px`,
  } as CSSProperties;

  // 首帧量不到尺寸（或框极小）：只渲染空壳，量到后再摆出各区域
  if (!frameReady) {
    return (
      <section
        ref={rootRef}
        className={styles.matchTable}
        aria-label="牌桌"
        style={rootStyle}
      />
    );
  }

  return (
    <section
      ref={rootRef}
      className={styles.matchTable}
      aria-label="牌桌"
      style={rootStyle}
    >
      {/* 左上角菜单按钮（位置和大小 = layout.menu）：点开浮层显示连接状态
          与「离开」（内容归房间页）；点外面或 Esc 关掉 */}
      <div ref={menuRef} className={styles.menu} style={rectStyle(layout.menu)}>
        <button
          type="button"
          className={styles.menuButton}
          aria-label="菜单"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M4 6h16M4 12h16M4 18h16"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>
        {menuOpen && menu !== undefined && (
          <div className={styles.menuPopup}>{menu}</div>
        )}
      </div>
      {/* 音乐 / 音效开关组（#45）：位置和大小 = layout.soundToggles——默认
          贴右上角，挡到座位槽时 tableLayout 已把它改到菜单按钮右侧 */}
      <div className={styles.toggles} style={rectStyle(layout.soundToggles)}>
        <SoundToggles />
      </div>
      {/* 菜单按钮下方（= layout.recentActions 区域）：断线提示不用点开菜单
          就能看到，有提示时占一行、最近动作让出一行；无提示时最近动作两行 */}
      <div
        className={styles.noticeArea}
        style={rectStyle(layout.recentActions)}
      >
        {linkHint !== undefined && (
          <p className={styles.linkHint} role="status">
            {linkHint}
          </p>
        )}
        {events !== undefined && (
          <RecentActions events={events} nicknames={nicknames} meId={meId} />
        )}
      </div>
      {/* 座位层：对手按出牌顺序落三条边的固定槽位，我的座位块在左下角；
          换向后座位直接换位（槽位分配随 direction 变），不加新动画 */}
      <SeatLayer
        match={match}
        meId={meId}
        hostPlayerId={hostPlayerId}
        nicknames={nicknames}
        connected={connected}
        layout={layout}
      />
      {/* 中央区：方向环 + 居中的弃牌堆（最近 5 张）+ 可点摸牌堆（#29）。
          能不能摸、要不要提示「点击摸牌」的判定与摸牌的提交都在这里，
          CenterTable 只管渲染 */}
      <CenterTable
        match={match}
        layout={layout}
        playedEpoch={playedEpoch}
        playedFrom={playedFrom}
        flipEpoch={flipEpoch}
        canDraw={controls.kind === "draw" && connected}
        showDrawHint={
          controls.kind === "draw" &&
          connected &&
          ![...cardStates.values()].some((state) => state === "playable")
        }
        onDraw={() => {
          clearHint();
          roomClient.submit({ type: "draw" });
        }}
      />
      {/* 操作区（浮在手牌上方）：弹层与各阶段按钮的 JSX 归 ActionArea，
          服务器错误自己订阅 store；本地提示（hint）与清提示的回调传下去 */}
      <ActionArea
        layout={layout}
        nicknames={nicknames}
        connected={connected}
        controls={controls}
        choosingColor={choosingColor}
        swapTargets={swapTargets}
        drawControl={drawControl}
        stackHint={stackHint}
        challenge={challenge}
        challengeNote={challengeNote}
        callUno={callUno}
        catchUno={catchUno}
        windowHint={windowHint}
        hint={hint}
        onClearHint={clearHint}
      />
      {/* 我的手牌：弧形大扇形（摆位由 handFan 按 metrics 与可出性算出），
          底边伸出牌桌底边 metrics.handCut × 牌高，被牌桌框裁掉；可出的牌抬起
          发光、点牌即出（处理留在父级）；摸到的牌从摸牌堆飞进手牌 */}
      <HandRow
        match={match}
        layout={layout}
        cardStates={cardStates}
        disabled={choosingColor || choosingSwap || !connected}
        dealing={dealing}
        leavingCard={leavingCard}
        drawnFly={drawnFly}
        onCardClick={handleCardClick}
      />
    </section>
  );
}
