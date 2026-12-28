import type {
  Card,
  Color,
  MatchEvent,
  MatchView,
  PlayDirection,
  RoomLinkState,
} from "@uno/client-core";
import {
  callUnoControl,
  catchUnoControl,
  matchControls,
  responseWindowHint,
} from "./matchControls";
import { incomingEvents } from "./matchAnimations";
import { soundById, type SoundId } from "./soundCatalog";
import {
  seatSlotIndexForPlayer,
  tableLayout,
  type TableSeatSide,
} from "./tableLayout";
import { turnTimer } from "./turnTimer";

// 「对局状态 → 待播音效列表」（规格 #33 触发一节）：全部规则的唯一落点，
// 组件与 hook 都不自己决定播什么。纯函数——所有输入显式传一个对象参数，
// 不读 store、不碰 DOM，也不修改入参。
//
// 输出按播放顺序排列。同一批事件的合成规则（出牌是锚点、摸牌并响、胜负
// 延迟等）随对应票在这里落地：含开局事件的一批只响发牌声（清单 #1 的
// 触发，首张的效果事件并入发牌声）；出牌按牌种选复合音（清单 #2–#8，
// #40），罚摸在锚点之后连响（#40；#42 把质疑失败与抓 UNO 成功也算锚点），
// 摸牌堆空、被跳过、换牌与手牌轮换的单独到达（清单 #12–#15，#41），指定
// 颜色、质疑、报抓 UNO 与胜负（清单 #10、#16–#20，#42）。事件音分「事件
// 批次」与「提醒音」两块：提醒音（#43）没有对应事件、靠比较前后两份视图
// 判定，排在事件音之后。跨调度的状态（两批最小间隔、同时发声上限）不在
// 这——都在 soundPlayer.ts，本模块保持无状态。

/**
 * 出牌音的落定延迟：新顶牌滑入弃牌堆的动画 0.4 秒（CenterTable.module.css
 * .playedCardFrom_* 的 played-in 动画时长），声音取同一来源、在落定那一刻响。
 * 清单写「约晚 0.3 秒」是估算，以动画实际时长为准。
 */
export const PLAYED_LAND_DELAY_MS = 400;

// 同一批事件的合成规则用到的界（#40；规格「同一批事件的合成规则」）
/** 罚摸连响的起始间隔：锚点复合音排程时刻之后 150 毫秒起响 */
const ANCHOR_DRAW_GAP_MS = 150;
/** 罚摸连响相邻两下的间隔（毫秒） */
const DRAW_CLICK_GAP_MS = 80;
/** 罚摸连响的封顶下数（一批之内，跨 drew 事件累计） */
const MAX_DRAW_CLICKS = 8;
/** 叠加音高的封顶（半音数）：累计张数再多也不再升 */
const STACK_PITCH_CAP_SEMITONES = 12;

// 指定颜色、质疑、报抓 UNO 与胜负的界（#42；规格「音效清单」A 表 10、16–20）
/** 四种颜色的指定颜色音高（半音数，红最低蓝最高）：同一组叮咚文件，间隔
 * 2 半音，远大于丰富度的 ±4%（≈0.68 半音）抖动，四色听得出差别 */
const COLOR_PITCH_SEMITONES: Record<Color, number> = {
  red: 0,
  yellow: 2,
  green: 4,
  blue: 6,
};
/** 抓 UNO 被罚的是我时的升调（「刺耳」，同一组蜂鸣文件；照滴答「变尖」
 * +5 半音的做法，规则给定的偏移在抖动之上叠加、不会被抖动抹掉） */
export const UNO_CAUGHT_HARSH_PITCH_SEMITONES = 7;
/** 胜负音相对这批事件音最晚结束时刻的延迟（最后那张牌的声音之后 300 毫秒） */
export const RESULT_DELAY_MS = 300;

/** 音高抖动幅度：规格的 ±4% 频率比换算成半音数 12·log2(1.04) ≈ 0.679 */
export const PITCH_JITTER_SEMITONES = 0.679;
/** 音量抖动幅度（dB，规格 ±1.5dB） */
export const VOLUME_JITTER_DB = 1.5;
/** 我的基准音量（比中性响一点；对手 −1.5，两者相差 3dB） */
export const ME_VOLUME_DB = 1.5;
/** 对手基准音量（比中性轻一点；闷不闷由播放器按视角低通，不在这） */
export const OPPONENT_VOLUME_DB = -1.5;
/** 座位落在左边的声像（规格 −0.6） */
export const SEAT_PAN_LEFT = -0.6;
/** 座位落在右边的声像（规格 +0.6；上边与我居中 0） */
export const SEAT_PAN_RIGHT = 0.6;

/** 一条待播音效（输出项） */
export interface PendingSound {
  /** 音效标识（音效表 soundCatalog.ts 的条目） */
  id: SoundId;
  /** 距调用时刻的延迟（毫秒） */
  delayMs: number;
  /** 变体下标（音效表 variants 数组内；#39 起随机选） */
  variantIndex: number;
  /** 音高偏移（半音数，0 为不变；#39 起随机抖动 ±4%） */
  pitchSemitones: number;
  /** 声像：−1 左 … 0 居中 … +1 右（#39 起按座位边产生） */
  pan: number;
  /**
   * 声像扫动的起点与终点（#41 清单 15 手牌轮换）：两个都给出时，播放器在
   * 整条音效的时长内把立体声声像从 panFrom 线性扫到 panTo（
   * StereoPannerNode.pan 的线性斜坡），pan 字段不再参与（留给不支持扫动
   * 的场合作静态回退值）；缺省时声像恒为 pan 不扫动。两个成对使用，
   * 只给其一按不扫处理。
   */
  panFrom?: number;
  panTo?: number;
  /** 音量偏移（dB；#39 起含视角基准与随机抖动 ±1.5dB） */
  volumeDb: number;
  /** 出牌者是不是我（播放器据此决定要不要低通；开局发牌按「我」处理） */
  fromMe: boolean;
  /** 响起时是否压低背景音乐（#46 消费） */
  duckMusic: boolean;
}

/** 对局座位与出牌方向：声像换算的输入（match 视图的 players 与 direction） */
export interface MatchSeats {
  /** 全部座位（含我，按出牌顺序；只需 playerId，MatchSeat 可直接赋值） */
  players: ReadonlyArray<{ playerId: string }>;
  /** 当前出牌方向（座位落槽顺序随方向镜像） */
  direction: PlayDirection;
}

/** 纯函数入参（对象类型，后面的票往里加字段：前后两份视图、
 * 回合计时剩余毫秒等） */
export interface MatchSoundsInput {
  /** 已处理的对局事件列表（累积；初值等于挂载时的列表，重连、重挂载不重播） */
  processedEvents: ReadonlyArray<MatchEvent>;
  /** 最新的对局事件列表（累积） */
  latestEvents: ReadonlyArray<MatchEvent>;
  /** 房间链路连接状态：提醒音只在已连接时响（事件音不受它限制） */
  linkState: RoomLinkState;
  /** 音效开关（#45）：关闭时输出为空（播放器侧另有门闸与停音） */
  soundEffectEnabled: boolean;
  /** 我的玩家 id：判断出牌者是我还是对手（#39 起产生视角与声像） */
  meId: string;
  /** 对局座位与出牌方向（#39 起算声像）；对局数据尚未到达时 undefined，
   *  此时对手的出牌声照响、按居中处理 */
  matchSeats?: MatchSeats | undefined;
  /** 上一份对局视图（#43）：提醒音靠比较前后两份视图判定；挂载后第一次
   *  是 undefined——判定时「以前不是我 / 没有这个机会」处理（开局第一手
   *  轮到我也要响），对局数据尚未到达时与 currentMatch 一起为 undefined */
  previousMatch?: MatchView | undefined;
  /** 这一份对局视图（#43）；对局数据尚未到达时 undefined，此时不产生提醒 */
  currentMatch?: MatchView | undefined;
  /** 上一秒的回合计时剩余毫秒（#43）：滴答按「秒数每减 1」判定；尚无
   *  上一次值（挂载后第一次）或不计时（null）时不产生滴答 */
  previousRemainingMs?: number | null | undefined;
  /** 这一秒的回合计时剩余毫秒（#43）；null 表示该房间不计时 */
  currentRemainingMs?: number | null | undefined;
  /** 随机源：变体选择与音高/音量抖动（hook 传 Math.random，测试注入固定序列） */
  random: () => number;
}

/**
 * 对局状态 → 待播音效列表，按播放顺序排列；没有该响的输出空数组。
 * 「刚到的事件」复用 matchAnimations.incomingEvents（按最长公共前缀找
 * 分叉点），与动画的判定一致。音效开关关闭时输出为空。提醒音排在
 * 事件音之后（等这一批事件音播完，见 reminderSounds）。
 */
export function matchSounds(input: MatchSoundsInput): PendingSound[] {
  if (!input.soundEffectEnabled) {
    return [];
  }
  const incoming = incomingEvents(input.processedEvents, input.latestEvents);
  const eventSounds = eventBatchSounds(
    incoming,
    input.meId,
    input.matchSeats,
    input.random,
  );
  return [...eventSounds, ...reminderSounds(input, eventSounds, incoming)];
}

/** 座位落边 → 声像：左 −0.6、右 +0.6、上边与我居中（规格丰富度一节） */
const SEAT_SIDE_PAN: Record<TableSeatSide, number> = {
  left: SEAT_PAN_LEFT,
  top: 0,
  right: SEAT_PAN_RIGHT,
};

/**
 * 出牌者 → 声像：座位落边用牌桌布局的纯算术换算（seatSlotIndexForPlayer →
 * seatSlots 的 side），用 0×0 空壳帧——落边只跟对手数与方向有关，不依赖量框
 * （照 MatchTable 的 DEGENERATE_FRAME 写法）。对局数据未到、出牌者不在座位
 * 表时居中 0；我自己出的牌也居中。
 */
function seatPanFor(
  matchSeats: MatchSeats | undefined,
  meId: string,
  playerId: string,
): number {
  if (matchSeats === undefined) {
    return 0;
  }
  const players = matchSeats.players;
  const seatIndex = players.findIndex((seat) => seat.playerId === playerId);
  if (seatIndex < 0) {
    return 0;
  }
  const meIndexRaw = players.findIndex((seat) => seat.playerId === meId);
  const meIndex = meIndexRaw < 0 ? 0 : meIndexRaw;
  if (seatIndex === meIndex) {
    return 0;
  }
  const layout = tableLayout(
    { width: 0, height: 0 },
    players.length - 1,
    matchSeats.direction,
  );
  const slot =
    layout.seatSlots[
      seatSlotIndexForPlayer(players.length, meIndex, seatIndex)
    ];
  return slot === undefined ? 0 : SEAT_SIDE_PAN[slot.side];
}

/**
 * 事件音：一批刚到的事件 → 待播列表（按事件顺序）；变体与抖动在这统一过。
 *
 * 同一批事件的合成规则（规格「同一批事件的合成规则」，#40、#41、#42 落地的部分）：
 * - 锚点事件：出牌（延迟 400，等落定动画）、challenged（不论成败，延迟 0）
 *   与 uno_caught（延迟 0，不落牌立即响；#42 的锚点扩展）。每个效果事件 /
 *   罚摸并入或跟随它**前面最近的一条**锚点事件——并入判定与锚点时刻都不用
 *   整批最后一条锚点的下标（两张出牌中间夹的效果事件跟第一张走）。
 *   同一批里跟在锚点后面的 skipped、direction_reversed、hands_rotated 不各
 *   响各的——skipped、direction_reversed 并进它前面最近那条出牌锚点的复合音
 *   （见 drawSkipSwapSounds，只对出牌锚点成立；质疑 / 抓 UNO 的复合音里没有
 *   唰层，被跳过照旧单独响）；出数字 0 时 hands_rotated 并成一条轮换复合音
 *   （#41）。
 * - 罚摸连响：前面最近一条锚点事件之后的 drew，在该锚点的排程时刻之后
 *   150 毫秒起连响（出牌锚点 400+150=550 起；质疑不论成败、抓 UNO 成功
 *   150 起），每张一下、间隔 80 毫秒、一批之内封顶 8 下。锚点之前到达的
 *   drew（比如摸完立刻打出、两个动作的批次并到一起送达）与没有锚点时
 *   单独到达的 drew 一样从延迟 0 起响——摸牌音在牌飞进手牌时响。每条
 *   drew 按 count 展开，count 大于 1 就是连续几下（间隔同为 80 毫秒）。
 * - 指定颜色、质疑、报抓 UNO（#42 清单 #10、#16–#19）：延迟 0 一条待播；
 *   wild_draw_four_returned 不另响。
 * - 含开局事件的一批只响发牌声（上面已有）；胜负（清单 #20）与最后那张
 *   牌同一批到达，延迟 = 最后一条出牌的结束时刻 + 300 毫秒（见
 *   resultSounds），排在全部事件音之后。
 */
function eventBatchSounds(
  batch: ReadonlyArray<MatchEvent>,
  meId: string,
  matchSeats: MatchSeats | undefined,
  random: () => number,
): PendingSound[] {
  if (batch.length === 0) {
    return [];
  }
  // 含开局事件的那一批只响发牌声，首张的效果事件不另响；发牌不是谁的
  // 动作，视角按「我」处理（不低通、音量取我的基准）
  if (batch.some((event) => event.type === "match_started")) {
    return [applyRichness(pendingSound("cardDeal", 0, true, 0), random)];
  }
  const sounds: PendingSound[] = [];
  /** 最后一条出牌的结束时刻（延迟 + 时长）：胜负的锚点（B3，清单 #20） */
  let lastPlayedEndMs: number | undefined;
  // 出牌：按牌种选复合音，带 stacked 的走叠加条目并按累计要摸张数升半音。
  // 数字 0 与同批跟在后面的手牌轮换并成一条轮换复合音（#41 清单 #15，
  // 一张牌落地仍只出一条待播），声像由方向决定，#39 的座位边对这条不适用
  for (const [index, event] of batch.entries()) {
    if (event.type !== "played") {
      continue;
    }
    const fromMe = event.playerId === meId;
    const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
    const rotationDirection =
      event.card.kind === "number" && event.card.value === 0
        ? rotationFollowing(batch, index)
        : undefined;
    const playedSound =
      rotationDirection === undefined
        ? pendingSound(
            playedSoundId(event.card, {
              jumpedIn: event.jumpedIn === true,
              stacked: event.stacked === true,
            }),
            PLAYED_LAND_DELAY_MS,
            fromMe,
            pan,
            stackedPitchSemitones(event.card, event.drawCount),
          )
        : pendingSound(
            "cardPlayRotate",
            PLAYED_LAND_DELAY_MS,
            fromMe,
            0,
            0,
            rotationSweep(rotationDirection),
          );
    sounds.push(applyRichness(playedSound, random));
    lastPlayedEndMs =
      playedSound.delayMs + soundById(playedSound.id).durationMs;
  }
  // 指定颜色、质疑、报抓 UNO（#42，清单 #10、#16–#19）
  sounds.push(...colorUnoSounds(batch, meId, matchSeats, random));
  // 罚摸连响：前面最近一条锚点之后的 drew 从锚点排程时刻 +150ms 起每 80ms
  // 一下（一批封顶 8 下）；同一锚点后的多条 drew 连续编号，换了锚点重新起；
  // 锚点之前或没有锚点的 drew 延迟 0，按 count 展开（连续几条无锚点的
  // drew 一样接着排）
  let scheduledClicks = 0;
  let currentAnchorIndex = -1;
  for (const [index, event] of batch.entries()) {
    if (event.type !== "drew") {
      continue;
    }
    const fromMe = event.playerId === meId;
    const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
    const anchor = anchorBefore(batch, index);
    const anchorIndex = anchor?.index ?? -1;
    if (anchorIndex !== currentAnchorIndex) {
      scheduledClicks = 0;
      currentAnchorIndex = anchorIndex;
    }
    const clicks =
      anchor !== undefined
        ? Math.max(0, Math.min(event.count, MAX_DRAW_CLICKS - scheduledClicks))
        : event.count;
    for (let n = 0; n < clicks; n += 1) {
      const delayMs =
        anchor !== undefined
          ? anchor.delayMs +
            ANCHOR_DRAW_GAP_MS +
            (scheduledClicks + n) * DRAW_CLICK_GAP_MS
          : n * DRAW_CLICK_GAP_MS;
      sounds.push(
        applyRichness(pendingSound("cardDraw", delayMs, fromMe, pan), random),
      );
    }
    scheduledClicks += clicks;
  }
  // 摸牌堆空、被跳过（单独到达）与换牌、手牌轮换（#41，清单 #12–#15）
  sounds.push(...drawSkipSwapSounds(batch, meId, matchSeats, random));
  // 胜负（#42 清单 #20）：要等全部事件音算完才知道锚点时刻，排最后
  sounds.push(...resultSounds(batch, sounds, lastPlayedEndMs, meId, random));
  return sounds;
}

/**
 * 一条事件前面最近的一条锚点事件（出牌、challenged 不论成败、uno_caught）
 * 的下标与排程时刻；前面没有锚点事件时返回 undefined。锚点按「离它最近」
 * 取而不是整批最后一条锚点（B2/B5）——效果事件与罚摸都跟自己前面的锚点走。
 */
function anchorBefore(
  batch: ReadonlyArray<MatchEvent>,
  index: number,
): { index: number; delayMs: number } | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    const event = batch[i];
    if (event.type === "played") {
      return { index: i, delayMs: PLAYED_LAND_DELAY_MS };
    }
    if (event.type === "challenged" || event.type === "uno_caught") {
      return { index: i, delayMs: 0 };
    }
  }
  return undefined;
}

/**
 * 指定颜色、质疑、报抓 UNO（#42，清单 #10、#16–#19）：延迟 0、各一条待播。
 * - 指定颜色（color_chosen）：四种颜色固定四个音（COLOR_PITCH_SEMITONES，
 *   红 0 黄 2 绿 4 蓝 6），对手指定时同样响——视角与声像照 #39（我的基准
 *   更响、对手按座位边）。
 * - 质疑（challenged，一个事件同时带发起与结果）：按 success 选条目——
 *   成功「咚 + 明亮」、失败「咚 + 低沉」；我是当事一方（challengerId 或
 *   accusedId 是我）时按我的基准更响（照 #41 换牌的写法：任何一方都算），
 *   声像取发起者（质疑是发起者的动作）的座位边。wild_draw_four_returned
 *   不另响（质疑成功复合音之后 +4 收回是结算的细目）。
 * - 报 UNO（uno_called）：两声上扬，谁的都响。
 * - 抓 UNO 成功（uno_caught，playerId 是被罚的人）：蜂鸣；被罚的是我时
 *   升调变刺耳（UNO_CAUGHT_HARSH_PITCH_SEMITONES）；抓的人和被罚的人都算
 *   当事一方（fromMe 照换牌：任何一方都按我的基准），声像取被罚者的座位边
 *   ——跟在他后面的罚摸连响同向，听得出是谁在被罚。
 * - 抓 UNO 失败（uno_catch_failed，byPlayerId 是抓错的人）：扑空的滑音；
 *   抓错的是我时按我的基准更响，声像取抓错者的座位边（扑空是他的动作）。
 */
function colorUnoSounds(
  batch: ReadonlyArray<MatchEvent>,
  meId: string,
  matchSeats: MatchSeats | undefined,
  random: () => number,
): PendingSound[] {
  const sounds: PendingSound[] = [];
  for (const event of batch) {
    if (event.type === "color_chosen") {
      const fromMe = event.playerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(
          pendingSound(
            "colorChosen",
            0,
            fromMe,
            pan,
            COLOR_PITCH_SEMITONES[event.color],
          ),
          random,
        ),
      );
      continue;
    }
    if (event.type === "challenged") {
      const fromMe = event.challengerId === meId || event.accusedId === meId;
      const pan = seatPanFor(matchSeats, meId, event.challengerId);
      sounds.push(
        applyRichness(
          pendingSound(
            event.success ? "challengeSuccess" : "challengeFailed",
            0,
            fromMe,
            pan,
          ),
          random,
        ),
      );
      continue;
    }
    if (event.type === "uno_called") {
      const fromMe = event.playerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(pendingSound("unoCalled", 0, fromMe, pan), random),
      );
      continue;
    }
    if (event.type === "uno_caught") {
      const punishedIsMe = event.playerId === meId;
      const fromMe = punishedIsMe || event.byPlayerId === meId;
      const pan = punishedIsMe
        ? 0
        : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(
          pendingSound(
            "unoCaught",
            0,
            fromMe,
            pan,
            punishedIsMe ? UNO_CAUGHT_HARSH_PITCH_SEMITONES : 0,
          ),
          random,
        ),
      );
      continue;
    }
    if (event.type === "uno_catch_failed") {
      const fromMe = event.byPlayerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.byPlayerId);
      sounds.push(
        applyRichness(pendingSound("unoCatchFailed", 0, fromMe, pan), random),
      );
    }
  }
  return sounds;
}

/**
 * 胜负（#42，清单 #20）：与最后一张牌的出牌事件同一批到达（质疑失败摸完
 * 也可能直接终局），hook 挂在房间页所以牌桌卸载也照样响。延迟 = 最后那张
 * 牌的声音结束的时刻（lastPlayedEndMs：最后一条出牌的延迟 + 时长）+
 * 300 毫秒（「胜负事件在最后那张牌的声音之后 300 毫秒起播」）——出牌后
 * 跟着罚摸时也不取罚摸的结束；这批没有出牌事件时按整批事件音最晚结束
 * 时刻算。我赢选 matchWon（短胜利旋律）、我输选 matchLost（低回的收尾）
 * ——对局结果永远是听者自己的事，两条都按「我」处理（全音量、居中、
 * 不低通）。结算页此后不再有事件，安静。
 */
function resultSounds(
  batch: ReadonlyArray<MatchEvent>,
  eventSounds: ReadonlyArray<PendingSound>,
  lastPlayedEndMs: number | undefined,
  meId: string,
  random: () => number,
): PendingSound[] {
  const finished = batch.find((event) => event.type === "finished");
  if (finished === undefined || finished.type !== "finished") {
    return [];
  }
  const anchorEndMs = lastPlayedEndMs ?? eventBatchEndMs(eventSounds);
  return [
    applyRichness(
      pendingSound(
        finished.winnerId === meId ? "matchWon" : "matchLost",
        anchorEndMs + RESULT_DELAY_MS,
        true,
        0,
      ),
      random,
    ),
  ];
}

/**
 * 手牌轮换的扫声像（#41，清单 #15）：正向（顺时针）从左扫到右、反向从右
 * 扫到左，幅度取座位落边的两界（−0.6 ↔ +0.6）；扫动时长由播放器按条目的
 * durationMs 排线性斜坡。#39 的「按座位边定声像」对这条不适用——它的
 * 声像由出牌方向决定。
 */
function rotationSweep(direction: PlayDirection): {
  panFrom: number;
  panTo: number;
} {
  return direction === "forward"
    ? { panFrom: SEAT_PAN_LEFT, panTo: SEAT_PAN_RIGHT }
    : { panFrom: SEAT_PAN_RIGHT, panTo: SEAT_PAN_LEFT };
}

/**
 * 出 0 之后同批跟着的手牌轮换的方向（#41 清单 #15 的并入判定）：轮换事件
 * 总是紧跟在打出 0 的出牌事件后面（规则引擎在牌落地时一起产出）；这批里
 * 这张 0 的后面没有轮换（未开 7/0 房规）返回 undefined。
 */
function rotationFollowing(
  batch: ReadonlyArray<MatchEvent>,
  playedIndex: number,
): PlayDirection | undefined {
  for (let i = playedIndex + 1; i < batch.length; i += 1) {
    const event = batch[i];
    if (event.type === "hands_rotated") {
      return event.direction;
    }
  }
  return undefined;
}

/**
 * 这批里在这条事件之前有没有出牌事件（skipped 的并入判定，B2）：有则被跳过
 * 已并进它前面最近那条出牌的复合音、不另响；没有则它是单独到达的（接受
 * 摸牌后失去回合、质疑失败等），响单独的「噗加闷响」。
 */
function precededByPlayed(
  batch: ReadonlyArray<MatchEvent>,
  index: number,
): boolean {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (batch[i]?.type === "played") {
      return true;
    }
  }
  return false;
}

/**
 * 这批里在这条手牌轮换之前有没有出 0 的出牌事件（#41 的并入判定，与
 * rotationFollowing 是同一事实的两头）：有则轮换已并进那条轮换复合音、
 * 不另响；没有则轮换是单独到达的（跳牌房规下效果在响应窗口关闭时才
 * 结算），响单独的「呼」。
 */
function precededByZeroPlay(
  batch: ReadonlyArray<MatchEvent>,
  rotatedIndex: number,
): boolean {
  for (let i = rotatedIndex - 1; i >= 0; i -= 1) {
    const event = batch[i];
    if (
      event.type === "played" &&
      event.card.kind === "number" &&
      event.card.value === 0
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 摸牌堆空、被跳过（单独到达）与换牌、手牌轮换（#41，清单 #12–#15 的
 * 单独到达部分）：四种事件都是
 * 延迟 0、一条待播；声像照常按当事玩家的座位边（手牌轮换例外，声像交给
 * 扫动，见下），视角增益由 pendingSound 按「当事方是不是我」给定。
 * - 无牌可摸（no_draw，两堆都空）：一声干瘪的嗒，没有摸牌声。
 * - 被跳过（skipped）：只有单独到达才响——同一批里跟在出牌事件后面的并入
 *   它前面最近那条出牌的复合音（cardPlaySkip 的唰层）不另响（#40 的合成
 *   规则，只对出牌锚点成立；并入判定按「前面有没有出牌」而不是整批最后
 *   一条出牌的下标——两张出牌中间夹的被跳过跟第一张走）；出牌之前到达或
 *   这批没有出牌的（接受摸牌后失去回合、质疑失败——质疑虽是罚摸连响的
 *   锚点，但它的复合音里没有唰层，被跳过照旧单独响、跳牌房规下效果在
 *   响应窗口关闭时结算）单独响「噗加闷响」，被跳过的是我时按我的基准更响。
 * - 换牌（hands_swapped，打出 7 选定对象后到达，与出牌不在同一批）：对调
 *   的两声咻；playerId 是打出 7 的人、targetPlayerId 是对象，我是其中
 *   任何一方都按我的基准更响。
 * - 手牌轮换单独到达（hands_rotated，跳牌房规下响应窗口关闭时才结算）：
 *   一声绕圈的「呼」，声像沿出牌方向扫过（rotationSweep）；跟在出 0 后面
 *   的已并进那条轮换复合音（precededByZeroPlay 判定），不另响。轮换不是
 *   谁的动作（事件里只有方向），视角按「我」处理（不低通），声像交给扫动。
 */
function drawSkipSwapSounds(
  batch: ReadonlyArray<MatchEvent>,
  meId: string,
  matchSeats: MatchSeats | undefined,
  random: () => number,
): PendingSound[] {
  const sounds: PendingSound[] = [];
  for (const [index, event] of batch.entries()) {
    if (event.type === "no_draw") {
      const fromMe = event.playerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(pendingSound("cardDrawEmpty", 0, fromMe, pan), random),
      );
      continue;
    }
    if (event.type === "skipped") {
      // 跟在它前面最近那条出牌后面的被跳过并入那张牌的复合音，不另响
      if (precededByPlayed(batch, index)) {
        continue;
      }
      const fromMe = event.playerId === meId;
      const pan = fromMe ? 0 : seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(pendingSound("playerSkipped", 0, fromMe, pan), random),
      );
      continue;
    }
    if (event.type === "hands_swapped") {
      const fromMe = event.playerId === meId || event.targetPlayerId === meId;
      // 声像取打出 7 的人的座位边（我就是打出者时 seatPanFor 给居中）
      const pan = seatPanFor(matchSeats, meId, event.playerId);
      sounds.push(
        applyRichness(pendingSound("handsSwapped", 0, fromMe, pan), random),
      );
      continue;
    }
    if (event.type === "hands_rotated") {
      // 跟在出 0 后面的已并进那条轮换复合音，不另响；单独到达的响「呼」，
      // 声像沿出牌方向扫（#39 的座位边对这条不适用）
      if (precededByZeroPlay(batch, index)) {
        continue;
      }
      sounds.push(
        applyRichness(
          pendingSound(
            "handsRotated",
            0,
            true,
            0,
            0,
            rotationSweep(event.direction),
          ),
          random,
        ),
      );
    }
  }
  return sounds;
}

/** 牌种与标记 → 出牌音条目：数字 #2、跳过 #3、反转 #4、+2 #5、万能 #6、+4 #7；
 * 带 stacked 的叠加出牌按牌种选 #8 的两条（+2 底是两下轻点、+4 底是沉重
 * 四下，叠加只发生在 +2/+4 上）；带 jumpedIn 的跳牌落地统一选 #9（#44）——
 * 不再按牌种选 #2–#7 的复合音；跳入的 +2 同时带 stacked 时音高仍按叠加
 * 规则走（调用处的 stackedPitchSemitones 不看条目） */
function playedSoundId(
  card: Card,
  markers: { jumpedIn: boolean; stacked: boolean },
): SoundId {
  if (markers.jumpedIn) {
    return "cardPlayJump";
  }
  if (markers.stacked) {
    return card.kind === "wild_draw_four"
      ? "cardPlayStackedFour"
      : "cardPlayStackedTwo";
  }
  switch (card.kind) {
    case "number":
      return "cardPlayNumber";
    case "skip":
      return "cardPlaySkip";
    case "reverse":
      return "cardPlayReverse";
    case "draw_two":
      return "cardPlayDrawTwo";
    case "wild":
      return "cardPlayWild";
    case "wild_draw_four":
      return "cardPlayDrawFour";
  }
}

/**
 * 叠加出牌的音高（#40）：在 +2/+4 的基础上，累计要摸的张数每多 2 张升
 * 半音、最多升 12 个半音——基数按牌种 +2 为 2、+4 为 4（+2 链累计 2、4、6
 * → 0、1、2 个半音）。音高由播放器作用到整条复合音的所有层（#39 的音高
 * 通路），丰富度的 ±4% 抖动在这之上叠加。stacked 事件总带 drawCount
 * （规则引擎置位 stacked 时一起写），万一缺失按不升处理。
 */
function stackedPitchSemitones(
  card: Card,
  drawCount: number | undefined,
): number {
  if (drawCount === undefined) {
    return 0;
  }
  const base = card.kind === "wild_draw_four" ? 4 : 2;
  return Math.min(
    STACK_PITCH_CAP_SEMITONES,
    Math.max(0, Math.floor((drawCount - base) / 2)),
  );
}

// 提醒音的界（#43；规格「音效清单」B 表与丰富度一节）
/** 多条提醒同时成立时相邻两条的间隔（毫秒），与两批最小间隔同量 */
const REMINDER_GAP_MS = 120;
/** 滴答「变尖」的升调（半音数）：最后 3 秒由规则升调，同一组文件 */
const TICK_SHARP_PITCH_SEMITONES = 5;
/** 滴答「变尖」的秒数界：显示秒数 ≤3（最后 3 秒）时升调 */
const TICK_SHARP_MAX_SECONDS = 3;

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
 * 每条都只对我响：fromMe 恒真、声像居中，交给 applyRichness 出变体与
 * 抖动（规则给定的音高偏移先叠加，滴答的升调不会被抖动抹掉）。
 */
function reminderSounds(
  input: MatchSoundsInput,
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
    applyRichness(
      pendingSound(
        prompt.id,
        base + index * REMINDER_GAP_MS,
        true,
        0,
        prompt.pitchSemitones,
      ),
      input.random,
    ),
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

/** 这一批事件音里最晚结束的时刻（延迟 + 时长的最大值）：提醒音的排程基准 */
function eventBatchEndMs(eventSounds: ReadonlyArray<PendingSound>): number {
  return eventSounds.reduce(
    (latest, sound) =>
      Math.max(latest, sound.delayMs + soundById(sound.id).durationMs),
    0,
  );
}

/**
 * 给一条基准待播项加上丰富度（#39）：随机选变体下标、随机微调音高（±4%）
 * 与音量（±1.5dB）。每条待播固定消耗 3 次随机数（变体、音高、音量），
 * 同一段随机序列输出确定。事件规则与试听页共用。
 */
export function applyRichness(
  sound: PendingSound,
  random: () => number,
): PendingSound {
  const entry = soundById(sound.id);
  const variantIndex = Math.floor(random() * entry.variants.length);
  const pitchJitter = (random() * 2 - 1) * PITCH_JITTER_SEMITONES;
  const volumeJitter = (random() * 2 - 1) * VOLUME_JITTER_DB;
  return {
    ...sound,
    variantIndex,
    pitchSemitones: sound.pitchSemitones + pitchJitter,
    volumeDb: sound.volumeDb + volumeJitter,
  };
}

/** 待播项基准：延迟、声像、视角由规则给定；规则自己定的音高偏移（#40 的
 * 叠加升半音）从 pitchSemitones 进，applyRichness 在它之上再叠 ±4% 抖动；
 * 扫声像（#41 清单 15）由 sweep 成对给出（panFrom/panTo，播放器按条目时长
 * 排线性斜坡）；变体、音量抖动交给 applyRichness */
function pendingSound(
  id: SoundId,
  delayMs: number,
  fromMe: boolean,
  pan: number,
  pitchSemitones = 0,
  sweep?: { panFrom: number; panTo: number },
): PendingSound {
  const entry = soundById(id);
  return {
    id,
    delayMs,
    variantIndex: 0,
    pitchSemitones,
    pan,
    panFrom: sweep?.panFrom,
    panTo: sweep?.panTo,
    volumeDb: fromMe ? ME_VOLUME_DB : OPPONENT_VOLUME_DB,
    fromMe,
    duckMusic: entry.duckMusic,
  };
}
