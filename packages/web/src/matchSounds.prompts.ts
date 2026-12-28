import type { MatchEvent, MatchView, RoomLinkState } from "@uno/client-core";
import {
  callUnoControl,
  catchUnoControl,
  matchControls,
  responseWindowHint,
} from "./matchControls";
import { type SoundId } from "./soundCatalog";
import { eventBatchEndMs, type PendingSound } from "./pendingSound";
import { emit } from "./matchSounds.eventSounds";
import { turnTimer } from "./turnTimer";

// 提醒音（规格 #33 清单 B 表 21–26，#43）：没有对应事件，靠比较前后两份
// 对局视图与前后两次回合计时判定，报/抓 UNO 与跳牌按钮的可用性沿用操作区
// 那套纯函数（matchControls）的结论。排在事件音之后（等这一批事件音播完）。
// 入口在 matchSounds.ts（汇总事件音与提醒音），待播的出口（emit）与事件音
// 合成规则在 matchSounds.eventSounds.ts，待播项类型在 pendingSound.ts。
// 纯函数——不读 store、不碰 DOM、不修改入参。

// 提醒音的界（#43；规格「音效清单」B 表与丰富度一节）
/** 多条提醒同时成立时相邻两条的间隔（毫秒），与两批最小间隔同量 */
const REMINDER_GAP_MS = 120;
/** 滴答「变尖」的升调（半音数）：最后 3 秒由规则升调，同一组文件 */
const TICK_SHARP_PITCH_SEMITONES = 5;
/** 滴答「变尖」的秒数界：显示秒数 ≤3（最后 3 秒）时升调 */
const TICK_SHARP_MAX_SECONDS = 3;

/** 提醒音判定的入参：整体入参里与提醒相关的字段（入口原样传入） */
export interface ReminderSoundsInput {
  /** 房间链路连接状态：提醒音只在已连接时响（事件音不受它限制） */
  linkState: RoomLinkState;
  /** 我的玩家 id */
  meId: string;
  /** 上一份对局视图（挂载后第一次是 undefined） */
  previousMatch?: MatchView | undefined;
  /** 这一份对局视图（对局数据尚未到达时 undefined，此时不产生提醒） */
  currentMatch?: MatchView | undefined;
  /** 上一秒的回合计时剩余毫秒（尚无上一次值或不计时时不产生滴答） */
  previousRemainingMs?: number | null | undefined;
  /** 这一秒的回合计时剩余毫秒；null 表示该房间不计时 */
  currentRemainingMs?: number | null | undefined;
  /** 随机源：变体选择与音高/音量抖动 */
  random: () => number;
}

/**
 * 提醒音（#43，清单 B 表 21–26）：没有对应事件，靠比较前后两份视图判定，
 * 报/抓 UNO 与跳牌按钮的可用性沿用操作区那套纯函数的结论。只在已连接时
 * 产生；对局数据尚未到达（currentMatch 是 undefined）时不产生；对手的
 * 机会不产生。previousMatch 为 undefined（挂载后第一次）时按本批有没有
 * 开局事件分流：有开局批，「以前的状态」按「不是我 / 没有这个机会」处理
 * （开局第一手轮到我也要响）；没有开局批，把上一份视图初始化成当前视图
 * ——刷新、重挂载、快照第一次到达都不重播提醒（规格：已处理列表的初值
 * 等于当前列表时输出为空）。
 *
 * 排序与延迟：排在这一批事件音之后，第一条的延迟 = 事件音里最晚结束的
 * 时刻（delayMs + durationMs 的最大值，发牌声约 1.2 秒之后才响「轮到你」
 * 就是这条规则的结果）；没有事件音时延迟 0。多条同时成立按 21 → 26 的
 * 顺序排，相邻两条间隔 REMINDER_GAP_MS。
 *
 * 每条都只对我响：fromMe 恒真、声像居中，交给 emit 出变体与抖动（规则
 * 给定的音高偏移先叠加，滴答的升调不会被抖动抹掉）。
 */
export function reminderSounds(
  input: ReminderSoundsInput,
  eventSounds: ReadonlyArray<PendingSound>,
  incoming: ReadonlyArray<MatchEvent>,
): PendingSound[] {
  if (input.linkState !== "connected" || input.currentMatch === undefined) {
    return [];
  }
  const meId = input.meId;
  const current = input.currentMatch;
  let previous = input.previousMatch;
  // 重挂载不重播（规格：已处理列表的初值等于当前列表时输出为空）：上一份
  // 视图是 undefined（挂载后第一次）且本批没有开局事件时，把上一份视图
  // 初始化成当前视图——刷新、重挂载、快照第一次到达时轮到我也不响；
  // 只有真的来了开局批，才按「以前不是我 / 没有这个机会」判定（开局第一手
  // 轮到我也要响）
  if (
    previous === undefined &&
    !incoming.some((event) => event.type === "match_started")
  ) {
    previous = current;
  }
  /** 21 → 26 顺序的待播提醒：滴答带规则给定的音高偏移，其余为 0 */
  const prompts: { id: SoundId; pitchSemitones: number }[] = [];

  // 21 轮到我出牌：当前玩家变成我；对局已结束（result 已出现）后轮次
  // 字段不再有意义，不响
  if (
    current.result === undefined &&
    current.currentPlayerId === meId &&
    previous?.currentPlayerId !== meId
  ) {
    prompts.push({ id: "promptMyTurn", pitchSemitones: 0 });
  }

  // 22 +2/+4 指到我：出现等待摸牌回应、轮到我回应（以前不是这个形态）
  const inMyDrawResponse = (match: MatchView | undefined): boolean =>
    match !== undefined &&
    match.phase === "awaiting_draw_response" &&
    match.currentPlayerId === meId;
  if (
    current.result === undefined &&
    inMyDrawResponse(current) &&
    !inMyDrawResponse(previous)
  ) {
    prompts.push({ id: "promptDrawTargeted", pitchSemitones: 0 });
  }

  // 23 该报 UNO：报 UNO 按钮从无到有（callUnoControl 的结论）
  if (
    callUnoControl(current, meId).kind === "call_uno" &&
    (previous === undefined || callUnoControl(previous, meId).kind === "none")
  ) {
    prompts.push({ id: "promptCallUno", pitchSemitones: 0 });
  }

  // 24 可以抓 UNO：抓 UNO 按钮从无到有（catchUnoControl 的结论）
  if (
    catchUnoControl(current, meId).kind === "catch_uno" &&
    (previous === undefined || catchUnoControl(previous, meId).kind === "none")
  ) {
    prompts.push({ id: "promptCatchUno", pitchSemitones: 0 });
  }

  // 25 可以跳牌：「可以跳牌」提示从无到有。responseWindowHint 的结论还
  // 覆盖「等待其他玩家回应…」（我自己开的窗口）与「等待响应窗口结束…」
  // （对手的窗口但我跳不了）——都不是我的机会，只有「我能跳」这一分支
  // 才响（判定与那个分支一致，见 canJumpIn）
  if (canJumpIn(current, meId) && !canJumpIn(previous, meId)) {
    prompts.push({ id: "promptJumpIn", pitchSemitones: 0 });
  }

  // 26 回合计时将尽：滴答
  const tick = turnTickPrompt(
    input.previousRemainingMs,
    input.currentRemainingMs,
    current,
    meId,
  );
  if (tick !== undefined) {
    prompts.push(tick);
  }

  const base = eventBatchEndMs(eventSounds);
  return prompts.map((prompt, index) =>
    emit(input.random, {
      id: prompt.id,
      delayMs: base + index * REMINDER_GAP_MS,
      fromMe: true,
      pan: 0,
      pitchSemitones: prompt.pitchSemitones,
    }),
  );
}

/**
 * 我此刻能不能跳进响应窗口（清单 #25）：responseWindowHint 有文案是门槛
 * （它只在可跳的响应窗口里有值），但文案还覆盖「等待其他玩家回应…」
 * （我自己开的窗口）与「等待响应窗口结束…」（对手的窗口但我跳不了）——
 * 都不是我的机会，再按它返回「可以跳牌！…」那一支的同一条件过滤：窗口
 * 出牌者不是我，且合法动作里有 play。
 */
function canJumpIn(match: MatchView | undefined, meId: string): boolean {
  if (match === undefined || responseWindowHint(match, meId) === undefined) {
    return false;
  }
  const window = match.responseWindow;
  return (
    window !== undefined &&
    window.playerId !== meId &&
    match.legalActions.some((action) => action.type === "play")
  );
}

/**
 * 清单 26 滴答的一条待播描述：这一秒该滴返回描述（音高按最后 3 秒升调），
 * 不该滴返回 undefined。轮到我出牌的判定用 matchControls（等待出牌与
 * 等待出摸到的牌两种形态）；秒数走 turnTimer——「与界面变橙同时开始」
 * 就是同一个 urgent（≤10 秒）判定。11 秒不滴；同一秒内重复调用秒数不再
 * 减、不重复；秒数回升（新一轮截止时间下发）不滴；滴到 0（已到点）为止；
 * 挂载后尚无上一次值、不计时（null）都不滴。
 */
function turnTickPrompt(
  previousRemainingMs: number | null | undefined,
  currentRemainingMs: number | null | undefined,
  match: MatchView,
  meId: string,
): { id: SoundId; pitchSemitones: number } | undefined {
  const timer = turnTimer(currentRemainingMs ?? null);
  const previousTimer = turnTimer(previousRemainingMs ?? null);
  if (
    timer === undefined ||
    previousTimer === undefined ||
    !timer.urgent ||
    timer.seconds >= previousTimer.seconds ||
    timer.seconds < 1 ||
    matchControls(match, meId).kind === "none"
  ) {
    return undefined;
  }
  return {
    id: "turnTick",
    pitchSemitones:
      timer.seconds <= TICK_SHARP_MAX_SECONDS ? TICK_SHARP_PITCH_SEMITONES : 0,
  };
}
