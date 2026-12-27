import { useEffect, useState } from "react";
import type { MatchEvent, MatchView } from "@uno/client-core";
import ActionArea from "./ActionArea";
import CenterTable from "./CenterTable";
import HandRow from "./HandRow";
import RecentActions from "./RecentActions";
import SeatLayer, { SeatStrip } from "./SeatLayer";
import type { NicknameEntry } from "./describeEvent";
import { useMatchAnimations } from "./useMatchAnimations";
import { useMatchControls } from "./useMatchControls";
import { useRoomStore } from "./roomStore";
import { roomClient } from "./unoClient";
import styles from "./MatchTable.module.css";

// 牌桌组件（issue #6 展示 + issue #7/#10/#11 操作 + issue #13 展示项 + #19 动画与桌面布局）：
// 一份对局视图 + 我的操作。
// 结构（issue #19 布局整理：满屏高度、内部不滚动，自上而下）：
// 顶部最近动作一行（固定高，内部滚动显示最近一批事件）→ 座位条（窄屏才有，
// 其他玩家的座位牌按行排在牌桌上方，桌面 CSS 隐藏）→ 桌区（围桌的座位：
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
  // 状态留在父级（拆分第二段）：手牌（点不能出的牌）和操作区（占位渲染）
  // 共用；服务器拒绝的提示由操作区自己订阅 store（见 ActionArea）
  const [hint, setHint] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (hint === undefined) {
      return;
    }
    const timer = window.setTimeout(() => setHint(undefined), 2500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  // 动画（issue #19）：发牌、出牌滑入、方向翻转、离场占位的状态和 effect
  // 都在 useMatchAnimations（拆分第一段）；hook 内部事件分发的 effect 仍声明
  // 在「记上一份手牌」的 effect 之前（那边要用旧的这份手牌）
  const { dealing, playedEpoch, playedFrom, flipEpoch, leavingCard } =
    useMatchAnimations(match, events, meId);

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

  return (
    <section className={styles.matchTable} aria-label="牌桌">
      {events !== undefined && (
        <RecentActions events={events} nicknames={nicknames} meId={meId} />
      )}
      {/* 窄屏座位条（手机竖屏适配）：其他玩家的座位牌按行排在牌桌上方，
          一行放不下 flex-wrap 换行（顺序见 tableSeats.narrowSeatOrder）；
          桌面用 CSS 隐藏这一条、显示椭圆层里的牌子，像素不动 */}
      <SeatStrip
        match={match}
        meId={meId}
        hostPlayerId={hostPlayerId}
        nicknames={nicknames}
        connected={connected}
      />
      <div className={styles.table}>
        {/* 座位层（拆分第二段）：位置、徽章与回合计时都自算，回合剩余时间
            自己订阅 store；中央区（拆分第二段）：只收对局和三个动画状态 */}
        <SeatLayer
          match={match}
          meId={meId}
          hostPlayerId={hostPlayerId}
          nicknames={nicknames}
          connected={connected}
        />
        <CenterTable
          match={match}
          playedEpoch={playedEpoch}
          playedFrom={playedFrom}
          flipEpoch={flipEpoch}
        />
      </div>

      {/* 操作区（拆分第二段）：弹层与各阶段按钮的 JSX 归 ActionArea，
          服务器错误自己订阅 store；本地提示（hint）与清提示的回调传下去 */}
      <ActionArea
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
      {/* 我的手牌（拆分第二段）：整行禁用 = 弹层出现期间或未连接；
          点牌的处理（handleCardClick）留在父级 */}
      <HandRow
        match={match}
        cardStates={cardStates}
        disabled={choosingColor || choosingSwap || !connected}
        dealing={dealing}
        leavingCard={leavingCard}
        onCardClick={handleCardClick}
      />
    </section>
  );
}
