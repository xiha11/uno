import { Fragment, useEffect, useRef, useState } from "react";
import type {
  Card,
  Color,
  ErrorMessage,
  MatchEvent,
  MatchView,
} from "@uno/client-core";
import CardFace, { ColorShape } from "./CardFace";
import { computeSeatPositions } from "./tableSeats";
import RecentActions from "./RecentActions";
import { nicknameOf, type NicknameEntry } from "./describeEvent";
import { COLOR_NAMES } from "./cardFaceLabel";
import { consumeEvents, dealInDirection } from "./matchAnimations";
import type { DealInDirection } from "./matchAnimations";
import {
  acceptDrawControl,
  callUnoControl,
  catchUnoControl,
  challengeControl,
  challengeHint,
  handCardStates,
  matchControls,
  responseWindowHint,
  shouldChooseColor,
  stackBlockedHint,
  swapTargetControl,
  turnBadge,
} from "./matchControls";
import { hostBadge } from "./seatBadges";
import { unoBadgeSeats } from "./unoBadge";
import { turnTimer } from "./turnTimer";
import {
  MATCH_ERROR_VISIBLE_MS,
  matchErrorHintUpdate,
  type MatchErrorHintState,
} from "./matchErrorHint";
import { useRoomStore } from "./roomStore";
import { roomClient } from "./unoClient";
import appStyles from "./App.module.css";
import styles from "./MatchTable.module.css";

// 牌桌组件（issue #6 展示 + issue #7/#10/#11 操作 + issue #13 展示项 + #19 动画与桌面布局）：
// 一份对局视图 + 我的操作。
// 结构（issue #19 布局整理：满屏高度、内部不滚动，自上而下）：
// 顶部最近动作一行（固定高，内部滚动显示最近一批事件）→ 桌区（围桌的座位：
// 其他玩家 + 标「我」的桌边位置 + 只剩一张牌的 UNO 标记；中央信息区）→
// 操作区（中央牌桌与手牌之间，固定最小高占位：选色弹层 + 选换牌对象弹层 +
// 摸一张 / 打出摸到的牌 + 保留 / 摸 N 张 + 质疑 + UNO! / 抓 UNO，按阶段出现）
// → 底部我的手牌一行
// （牌多时自动重叠，不出横向滚动条）。
// 能出的牌高亮、不能出的变暗；点手牌出牌；本地提示（还没轮到你、这张牌不能出）
// 短暂显示；服务器拒绝（illegal_action）同样显示在操作区的提示占位里
// （前端修复五：几秒后自动消失，判定见 matchErrorHint），不再挂在房间页底部。
// 叠加房规（issue #14）：等待摸牌回应阶段能接的 +2/+4 同样高亮可点（走 stack
// 消息），接不上（顶牌 +4、手里只有 +2）时在操作区说明原因；房规关闭时
// 不出任何叠加相关的界面。
// 响应窗口（issue #16 跳牌）：窗口里能跳的牌同样高亮可点（跳牌就是普通
// play 消息），操作区显示窗口等待提示（能跳 / 等别人跳 / 等别人回应）；
// 有 UNO 要报的响应窗口（issue #13）在同一操作区给出「UNO!」「抓 UNO」按钮。
// 动画只用 CSS：对局开始手牌飞入（match_started）、弃牌堆顶新牌滑入（played）、
// 方向箭头翻转（direction_reversed），都由快照附带的事件触发；动画期间操作照常可用。
// 未连接时所有对局操作不可用：快照可能已过期（服务器可能已把回合交给托管 AI），
// 手牌一律按不可出的样式显示（不高亮），「轮到你出牌」的回合标记、响应窗口
// 提示与回合计时都不显示，让位给房间页顶部的连接状态提示（判定见 matchControls）。
// 回合计时（issue #9）：轮到的玩家座位牌上显示剩余秒数，client-core 每秒更新
// 一次（经时钟同步），剩 10 秒以内换醒目样式；不计时（turnDeadline 为 null）
// 或未连接时（没有新快照，继续倒数会误导）不显示。

interface MatchTableProps {
  /** 我的对局视图，即房间快照里的 room.match */
  match: MatchView;
  /** 我自己的 playerId */
  meId: string;
  /** 房主的 playerId（房间快照的 hostPlayerId）：座位牌上标记房主 */
  hostPlayerId: string;
  /** 来自房间快照的 seats */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 对局事件（快照附带，按发生顺序）；不传就不显示最近动作提示 */
  events?: ReadonlyArray<MatchEvent>;
}

// 选色弹层的四个颜色按钮，按引擎列出 choose_color 的固定顺序（红黄绿蓝）
const CHOICE_COLORS: ReadonlyArray<Color> = ["red", "yellow", "green", "blue"];

// 发牌动画的总时长（每张错开 70ms + 单张 0.45s，见样式），播完后由定时器摘掉动画类，
// 之后摸进手牌的牌不再播飞入动画；上限 1.5 秒（issue #19）
const DEAL_ANIMATION_MS = 1200;
// 我出的那张牌在手牌区保留退出占位的时长（动画 0.35s，稍长留出余量）
const LEAVING_CARD_MS = 400;

// 出牌方向箭头：forward 的弧沿屏幕绕行方向画（sweep=1），backward 相反（sweep=0），
// 两条弧绕行方向相反、箭头落点分别在左、右侧，配合文字可辨。
// flip：方向刚反转时绕竖轴翻转一次（direction_reversed 事件触发；调用处以
// key 控制重播，动画只播一次、结束停在原位，见样式 directionArrowFlip）。
function DirectionArrow({
  forward,
  flip,
}: {
  forward: boolean;
  flip?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      className={
        flip
          ? `${styles.directionArrow} ${styles.directionArrowFlip}`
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

// 服务器拒绝的提示（前端修复五）：挂载即显示文案、几秒后自动消失（到点
// 返回 null，操作区高度由 .actionArea 的最小高度兜住、不把手牌顶得跳动）；
// 显示与到期的状态推进在 matchErrorHint（纯函数，有单测）。
// 父级用文案做 key：新的拒绝（换了文案）重挂载、重新计时。
function MatchErrorHint({ error }: { error: ErrorMessage }) {
  const [state, setState] = useState<MatchErrorHintState>(() =>
    matchErrorHintUpdate({ kind: "server_error", error }),
  );
  useEffect(() => {
    if (state.text === undefined) {
      return;
    }
    const timer = window.setTimeout(
      () => setState(matchErrorHintUpdate({ kind: "dismiss" })),
      MATCH_ERROR_VISIBLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [state]);
  if (state.text === undefined) {
    return null;
  }
  return (
    <p className={styles.actionHint} aria-live="polite">
      {state.text}
    </p>
  );
}

export default function MatchTable({
  match,
  meId,
  hostPlayerId,
  nicknames,
  events,
}: MatchTableProps) {
  // 链路就绪（已连接且不在「回到座位」途中）才允许对局操作；状态提示在房间页
  const connected = useRoomStore((state) => state.linkState) === "connected";
  // 叠加房规（issue #14）：开关来自房间快照的 houseRules（视图里没有这份信息），
  // 关闭时手牌高亮与提示都不出现叠加相关的内容
  const stacking = useRoomStore(
    (state) => state.room?.houseRules.stacking === true,
  );
  const cardStates = handCardStates(match, meId, { stacking, connected });
  const controls = matchControls(match, meId);
  // 轮到我选颜色：弹出选色弹层，期间手牌不可点（issue #10）
  const choosingColor = shouldChooseColor(match, meId);
  // 轮到我选换牌对象（issue #15 7/0 换牌）：同一套弹层样式，与选色互斥
  const swapTargets = swapTargetControl(match, meId);
  const choosingSwap = swapTargets.kind === "swap_target";
  // 轮到我接受摸牌：操作区显示「摸 N 张」（N 取待摸张数）
  const drawControl = acceptDrawControl(match, meId);
  // 叠加接不上时的原因提示（issue #14）：只在叠加房规开启且轮到我时可能有
  const stackHint = stackBlockedHint(match, meId, stacking);
  // 轮到我且这次摸牌可质疑：操作区在「摸 N 张」旁显示「质疑」（issue #11），
  // 按钮旁带一句说明（规格用户故事 52，前端修复五）
  const challenge = challengeControl(match, meId);
  const challengeNote = challengeHint(match, meId);
  // 有 UNO 要报的响应窗口（issue #13）：我是出牌者且还没报 →「UNO!」按钮；
  // 不是出牌者且他还没报 →「抓 UNO」按钮。两者按角色互斥，与跳牌高亮不互斥
  const callUno = callUnoControl(match, meId);
  const catchUno = catchUnoControl(match, meId);
  // 响应窗口（issue #16 跳牌）：窗口期间的等待提示；只有可跳的窗口才有，
  // 未连接时不显示（催促让位给连接状态提示）
  const windowHint = responseWindowHint(match, meId, connected);
  // 只剩一张牌的玩家：座位牌上显示 UNO 标记（含我；对局结束后消失，issue #13）
  const unoBadges = unoBadgeSeats(match);
  // 回合计时（issue #9）：client-core 每秒更新的剩余毫秒数；null 表示不计时
  const turnRemainingMs = useRoomStore((state) => state.turnRemainingMs);
  const turnTimerView = turnTimer(turnRemainingMs);
  // 本地操作提示：点不能出的牌、没轮到等，短暂显示后自动消失
  const [hint, setHint] = useState<string | undefined>(undefined);
  // 服务器拒绝（前端修复五）：由 MatchErrorHint 显示在操作区（手牌和按钮
  // 附近、不撑高页面），几秒后自动消失；开始新对局/进入结算时 store 层清掉
  // 错误（unoClient.ts 桥接），提示随之不再渲染。key 用文案：新错误（哪怕
  // 文案相同之后又来一条不同的）重挂载、重新计时
  const serverError = useRoomStore((state) => state.error);
  // ===== 动画（issue #19）：都由快照附带的对局事件触发，本身只用 CSS（样式见
  // MatchTable.module.css）；初始值按挂载时事件列表里已有的动画事件取，避免
  // 开局挂载后先渲染一帧没有动画的手牌再重播。
  // 发牌：对局开始（match_started）时我的手牌从摸牌堆方向依次飞入；播完由
  // 定时器摘掉动画类，之后摸进手牌的牌不再重播
  const [dealing, setDealing] = useState(
    () => events?.some((event) => event.type === "match_started") ?? false,
  );
  // 出牌：弃牌堆顶新牌从出牌者的方向滑入落定，played 每来一次换一次 key 重挂载重播；
  // playedFrom 记录最近一次出牌者坐的方位
  const [playedEpoch, setPlayedEpoch] = useState(0);
  const [playedFrom, setPlayedFrom] = useState<DealInDirection>("bottom");
  // 方向反转：direction_reversed 事件让箭头翻转一次，同样换 key 重播；
  // 开局首张是反转牌时挂载即播（初始事件列表里就有这条）
  const [flipEpoch, setFlipEpoch] = useState(() =>
    events?.some((event) => event.type === "direction_reversed") ? 1 : 0,
  );
  // 我出的那张牌：按它原来的位置在手牌区留一个淡出占位，播完移除
  const [leavingCard, setLeavingCard] = useState<
    { card: Card; index: number } | undefined
  >(undefined);
  // 已处理完的事件列表：事件到达时用它算「刚到的」部分；挂载时的触发由上面的
  // 初始值负责，这里从空比起会重复触发，所以初始就指向挂载时的事件列表
  const consumedEventsRef = useRef<ReadonlyArray<MatchEvent> | undefined>(
    events,
  );
  // 上一份手牌：判断我出的牌原来在手牌区的位置
  const previousHandRef = useRef<ReadonlyArray<Card>>(match.hand);
  // 我的座位下标不在座位列表时（正常不会发生）按 0 处理，保证布局函数拿到合法输入
  const myIndex = match.players.findIndex((seat) => seat.playerId === meId);

  useEffect(() => {
    if (hint === undefined) {
      return;
    }
    const timer = window.setTimeout(() => setHint(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  // 事件到达：把刚到的部分分发给三个动画（发牌、出牌、方向反转）
  useEffect(() => {
    if (events === undefined) {
      return;
    }
    const { incoming, consumed } = consumeEvents(
      consumedEventsRef.current,
      events,
    );
    consumedEventsRef.current = consumed;
    if (incoming.length === 0) {
      return;
    }
    if (incoming.some((event) => event.type === "match_started")) {
      setDealing(true);
    }
    if (incoming.some((event) => event.type === "direction_reversed")) {
      setFlipEpoch((epoch) => epoch + 1);
    }
    const playedEvents = incoming.filter(
      (event): event is Extract<MatchEvent, { type: "played" }> =>
        event.type === "played",
    );
    if (playedEvents.length === 0) {
      return;
    }
    setPlayedEpoch((epoch) => epoch + 1);
    const lastPlayed = playedEvents.at(-1);
    if (lastPlayed === undefined) {
      return;
    }
    // 出牌者坐的方位决定新顶牌滑入的来向（座位位置以我的座位为正下方计算）
    const seatIndex = match.players.findIndex(
      (seat) => seat.playerId === lastPlayed.playerId,
    );
    if (seatIndex >= 0) {
      const position = computeSeatPositions(
        match.players.length,
        myIndex < 0 ? 0 : myIndex,
        match.direction,
      )[seatIndex];
      if (position !== undefined) {
        setPlayedFrom(dealInDirection(position));
      }
    }
    // 我自己出的牌：按它在上一份手牌里的位置留退出占位
    const mine = playedEvents.filter((event) => event.playerId === meId).at(-1);
    if (mine !== undefined) {
      const index = previousHandRef.current.findIndex(
        (card) => card.id === mine.card.id,
      );
      if (index >= 0) {
        setLeavingCard({ card: mine.card, index });
      }
    }
  }, [events, meId, myIndex, match.players, match.direction]);

  // 发牌动画播完摘掉动画类
  useEffect(() => {
    if (!dealing) {
      return;
    }
    const timer = window.setTimeout(() => setDealing(false), DEAL_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [dealing]);

  // 退出占位播完移除
  useEffect(() => {
    if (leavingCard === undefined) {
      return;
    }
    const timer = window.setTimeout(
      () => setLeavingCard(undefined),
      LEAVING_CARD_MS,
    );
    return () => window.clearTimeout(timer);
  }, [leavingCard]);

  // 手牌变化后记录下来，供下一次 played 检测被出的牌原来的位置；
  // 必须声明在事件分发 effect 之后，那边要用旧的这份手牌
  useEffect(() => {
    previousHandRef.current = match.hand;
  }, [match.hand]);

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
      showHint("还没轮到你");
      return;
    }
    showHint("这张牌现在不能出");
  }

  const nicknameById = new Map(
    nicknames.map((entry) => [entry.playerId, entry.nickname]),
  );
  // 托管中的玩家（issue #17）：座位牌上显示「托管中」（真人断线由 AI 代替决策，
  // 重连后消失；快照的 seats 带标记，AI 座位恒为 false）
  const takeoverIds = new Set(
    nicknames
      .filter((entry) => entry.takeover === true)
      .map((entry) => entry.playerId),
  );
  // 当前颜色是 null 表示有人在选颜色（万能牌/+4 已打出、颜色未定），界面显示「待选择」
  const currentColor = match.currentColor;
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
            // 房主标记（本次任务）：和大厅座位列表一致的「房主」徽章；
            // 房主转移后跟最新快照走，判定见 seatBadges.hostBadge
            const host = hostBadge(seat.playerId, hostPlayerId);
            // 当前玩家的回合标记：轮到我是「轮到你出牌」，别人是「出牌中」；
            // 未连接时不显示（快照可能已过期，判定见 matchControls.turnBadge）
            const seatBadge = turnBadge(match, seat.playerId, {
              meId,
              connected,
            });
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
                {/* 房主（本次任务）：与大厅一致的胶囊徽章，排在状态标记之前 */}
                {host !== undefined && (
                  <span className={styles.hostBadge}>{host.text}</span>
                )}
                {/* 只剩一张牌的玩家（含我）：文字加感叹号，不只靠颜色区分（issue #13） */}
                {unoBadges.has(seat.playerId) && (
                  <span className={styles.unoBadge}>UNO!</span>
                )}
                {/* 托管中（issue #17）：真人断线由 AI 代替决策；徽章样式沿用
                    待摸徽章的警示配色（.drawPendingBadge） */}
                {takeoverIds.has(seat.playerId) && (
                  <span className={styles.drawPendingBadge}>托管中</span>
                )}
                {isCurrent && seatBadge !== undefined && (
                  <span className={styles.turnBadge}>{seatBadge}</span>
                )}
                {/* 回合计时（issue #9）：轮到玩家的剩余秒数；醒目档文字加
                    「仅剩」并加粗，不只靠颜色（不计时或未连接时不渲染——
                    断线期间没有新快照，继续倒数会误导） */}
                {isCurrent && connected && turnTimerView !== undefined && (
                  <span
                    className={
                      turnTimerView.urgent
                        ? `${styles.turnTimer} ${styles.turnTimerUrgent}`
                        : styles.turnTimer
                    }
                  >
                    {turnTimerView.label}
                  </span>
                )}
                {/* +2/+4 的被迫摸牌：被指到的就是当前玩家，所有人可见（接受按钮在下方操作区，见 drawControl） */}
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
            {/* 出牌到位动画的包装层：played 事件每来一次换一次 key 重挂载重播，
                从出牌者的方向滑入（方向 class 只有四种，见样式 playedCardFrom_*） */}
            <div
              key={playedEpoch}
              className={[
                styles.playedCard,
                playedEpoch > 0 ? styles[`playedCardFrom_${playedFrom}`] : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <CardFace
                card={match.discardTop}
                size="discard"
                chosenColor={currentColor ?? undefined}
              />
            </div>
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
                  <ColorShape color={currentColor} />
                </div>
                <p className={styles.infoText}>
                  当前颜色：{COLOR_NAMES[currentColor]}
                </p>
              </>
            )}
            <DirectionArrow
              key={flipEpoch}
              forward={match.direction === "forward"}
              flip={flipEpoch > 0}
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

      {/* 操作区（issue #19 布局整理）：中央牌桌与手牌之间，固定最小高度占位
          （见样式 .actionArea），按钮按阶段出现不把手牌顶得跳动。
          选色弹层也在这里（不再放牌桌顶部，出牌后不用滚动就能看到）：
          万能牌/+4 落地后轮到我选当前颜色，四个按钮用该颜色的底色 +
          卡面同款形状标记（灰度下靠形状可辨），出现期间手牌禁用（见 handRow） */}
      <div className={styles.actionArea}>
        {choosingColor && (
          <div
            className={styles.colorChoice}
            role="group"
            aria-label="选择当前颜色"
          >
            <p className={styles.colorChoiceTitle}>
              万能牌已打出，请选择当前颜色
            </p>
            <div className={styles.colorChoiceRow}>
              {CHOICE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={`${styles.colorChoiceButton} ${styles[`colorChoiceButton_${color}`]}`}
                  aria-label={`选择${COLOR_NAMES[color]}作为当前颜色`}
                  disabled={!connected}
                  onClick={() => {
                    clearHint();
                    roomClient.submit({ type: "choose_color", color });
                  }}
                >
                  <ColorShape
                    color={color}
                    className={styles.colorChoiceShape}
                  />
                  {COLOR_NAMES[color]}
                </button>
              ))}
            </div>
          </div>
        )}
        {/* 换牌对象弹层（issue #15 7/0 换牌）：打出 7 后轮到我选交换手牌的
            对象，样式与选色弹层同一套（.colorChoice 外框 + 按钮基类，
            底色中性）；候选是其它每个玩家（排除自己、按座位顺序），
            按钮上带昵称和手牌张数。出现期间手牌禁用（见 handRow） */}
        {swapTargets.kind === "swap_target" && (
          <div
            className={styles.colorChoice}
            role="group"
            aria-label="选择交换手牌的对象"
          >
            <p className={styles.colorChoiceTitle}>
              7 已打出，请选择交换手牌的对象
            </p>
            <div className={styles.colorChoiceRow}>
              {swapTargets.choices.map((choice) => (
                <button
                  key={choice.playerId}
                  type="button"
                  className={`${styles.colorChoiceButton} ${styles.swapChoiceButton}`}
                  disabled={!connected}
                  onClick={() => {
                    clearHint();
                    roomClient.submit({
                      type: "choose_swap_target",
                      targetPlayerId: choice.playerId,
                    });
                  }}
                >
                  {nicknameOf(choice.playerId, nicknames)}（{choice.handCount}{" "}
                  张）
                </button>
              ))}
            </div>
          </div>
        )}
        {/* 阶段按钮：摸一张 / 打出这张牌 + 保留 / 摸 N 张 + 质疑，未连接时禁用 */}
        {(controls.kind !== "none" ||
          drawControl.kind === "accept_draw" ||
          challenge.kind === "challenge") && (
          <div className={styles.actionRow}>
            {controls.kind === "draw" && (
              <button
                type="button"
                className={appStyles.primaryButton}
                disabled={!connected}
                onClick={() => {
                  clearHint();
                  roomClient.submit({ type: "draw" });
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
                    roomClient.submit({
                      type: "play_drawn",
                      cardId: controls.drawnCard.id,
                    });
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
                    roomClient.submit({ type: "keep_drawn" });
                  }}
                >
                  保留
                </button>
              </>
            )}
            {/* 被迫摸牌轮到我回应：可以立刻接受，不必等超时；这次摸牌由 +4 造成时
                还可以质疑（质疑是我的第一个动作，先按质疑就不用再摸） */}
            {drawControl.kind === "accept_draw" && (
              <button
                type="button"
                className={appStyles.primaryButton}
                disabled={!connected}
                onClick={() => {
                  clearHint();
                  roomClient.submit({ type: "accept_draw" });
                }}
              >
                摸 {drawControl.count} 张
              </button>
            )}
            {/* 质疑刚才的 +4：成功则出牌者收回 +4 摸 4 张，失败则我摸 6 张并跳过回合；
                按钮旁说明「质疑只能作为你的第一个动作」（用户故事 52） */}
            {challenge.kind === "challenge" && (
              <>
                <button
                  type="button"
                  className={appStyles.button}
                  disabled={!connected}
                  onClick={() => {
                    clearHint();
                    roomClient.submit({ type: "challenge" });
                  }}
                >
                  质疑
                </button>
                {challengeNote !== undefined && (
                  <span className={styles.actionLabel}>{challengeNote}</span>
                )}
              </>
            )}
          </div>
        )}
        {/* 报 UNO（issue #13）：我打出倒数第二张牌后的响应窗口内还没报时，
            醒目按钮宣告 UNO；报过（或窗口关闭）按钮消失 */}
        {callUno.kind === "call_uno" && (
          <div className={styles.actionRow}>
            <button
              type="button"
              className={appStyles.primaryButton}
              disabled={!connected}
              onClick={() => {
                clearHint();
                roomClient.submit({ type: "call_uno" });
              }}
            >
              UNO!
            </button>
          </div>
        )}
        {/* 抓 UNO（issue #13）：窗口出牌者没报 UNO 时其他人可抓他（罚摸两张）；
            他报过（或窗口关闭）按钮消失。称呼沿用 describeEvent 的昵称函数 */}
        {catchUno.kind === "catch_uno" && (
          <div className={styles.actionRow}>
            <button
              type="button"
              className={appStyles.button}
              disabled={!connected}
              onClick={() => {
                clearHint();
                roomClient.submit({
                  type: "catch_uno",
                  targetPlayerId: catchUno.targetPlayerId,
                });
              }}
            >
              抓 {nicknameOf(catchUno.targetPlayerId, nicknames)} 没报 UNO
            </button>
          </div>
        )}
        {/* 响应窗口的等待提示（issue #16 跳牌）：只在可跳的窗口期间出现，
            不挡手牌；报 UNO / 抓 UNO 的按钮已由 issue #13 加在同一操作区 */}
        {windowHint !== undefined && (
          <p className={styles.windowHint} aria-live="polite">
            {windowHint}
          </p>
        )}
        {/* 叠加接不上的原因提示（issue #14）：顶牌 +4、手里只有 +2、叠加开启
            且轮到我时说明为什么 +2 没有高亮；其他情况不渲染 */}
        {stackHint !== undefined && (
          <p className={styles.windowHint} aria-live="polite">
            {stackHint}
          </p>
        )}
        {/* 服务器拒绝的提示（前端修复五）：显示在手牌和按钮附近的固定占位，
            几秒自动消失（MatchErrorHint）；开始新对局/进入结算时 store 清掉
            错误，不再渲染。没有服务器拒绝时占位让给本地操作提示 */}
        {serverError !== undefined ? (
          <MatchErrorHint key={serverError.message} error={serverError} />
        ) : (
          /* 本地操作提示的固定占位：内容变化时读屏播报（aria-live="polite"） */
          <p className={styles.actionHint} aria-live="polite">
            {hint ?? ""}
          </p>
        )}
      </div>
      {/* 我的手牌：按 match.hand 的顺序（服务器已排好）一行排开；
          能出的 playable、不能出的 dimmed，点牌出牌（见 handleCardClick；
          响应窗口里能跳的牌也高亮可点）；选色 / 选换牌对象弹层出现期间
          整行禁用（先完成选择才能继续），未连接时也整行禁用（不能跳牌）。
          dealing 时每张牌带发牌飞入动画（按行内位置错开延迟，见样式 handRowDealing）；
          我出的牌按原位置留一个淡出占位（leavingCard，pointer-events 已关，点不到） */}
      <div
        className={[styles.handRow, dealing ? styles.handRowDealing : ""]
          .filter(Boolean)
          .join(" ")}
      >
        {match.hand.map((card, index) => (
          <Fragment key={card.id}>
            {leavingCard?.index === index && (
              <div className={styles.leavingCard} aria-hidden="true">
                <CardFace card={leavingCard.card} size="hand" />
              </div>
            )}
            <button
              type="button"
              className={styles.handCardButton}
              disabled={choosingColor || choosingSwap || !connected}
              onClick={() => handleCardClick(card.id)}
            >
              <CardFace
                card={card}
                size="hand"
                state={cardStates.get(card.id) ?? "normal"}
              />
            </button>
          </Fragment>
        ))}
        {/* 被出的牌原来是最后一张时，占位排在行尾 */}
        {leavingCard !== undefined &&
          leavingCard.index === match.hand.length && (
            <div className={styles.leavingCard} aria-hidden="true">
              <CardFace card={leavingCard.card} size="hand" />
            </div>
          )}
      </div>
    </section>
  );
}
