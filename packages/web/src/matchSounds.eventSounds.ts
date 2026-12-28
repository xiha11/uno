import type { Card, Color, MatchEvent, PlayDirection } from "@uno/client-core";
import {
  SEAT_PAN_LEFT,
  SEAT_PAN_RIGHT,
  soundById,
  type SoundId,
} from "./soundCatalog";
import { seatSideForPlayer, type TableSeatSide } from "./tableLayout";
import {
  eventBatchEndMs,
  pendingSound,
  type PendingSound,
} from "./pendingSound";
import { applyRichness } from "./matchSounds.variety";

// 座位落边的声像两界在音效表（soundCatalog，条目的默认扫动也用它）定义，
// 这里按「规则模块导出」再导出——试听路由的座位边换算从这取，不写死数值。
export { SEAT_PAN_LEFT, SEAT_PAN_RIGHT };

// 事件音（规格 #33 清单 A 表）：一批刚到的对局事件 → 待播列表的合成规则
// 全部在这——出牌按牌种选复合音（清单 #2–#8，#40；#44 跳牌）、罚摸连响
// （#40；#42 把质疑失败与抓 UNO 成功也算锚点）、摸牌堆空 / 被跳过 / 换牌 /
// 手牌轮换的单独到达（清单 #12–#15，#41）、指定颜色 / 质疑 / 报抓 UNO 与
// 胜负（清单 #10、#16–#20，#42）。入口在 matchSounds.ts（汇总事件音与
// 提醒音），丰富度（变体、抖动）在 matchSounds.variety.ts，待播项的类型
// 与基准构造在 pendingSound.ts（中立）。纯函数——不读 store、不碰 DOM、
// 不修改入参；跨调度的状态（两批最小间隔、同时发声上限）不在这，都在
// soundPlayer.ts。

/**
 * 出牌音的落定延迟：新顶牌滑入弃牌堆的动画 0.4 秒（CenterTable.module.css
 * .playedCardFrom_* 的 played-in 动画时长），声音取同一来源、在落定那一刻响。
 * 清单写「约晚 0.3 秒」是估算，以动画实际时长为准。
 */
const PLAYED_LAND_DELAY_MS = 400;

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
const UNO_CAUGHT_HARSH_PITCH_SEMITONES = 7;
/** 胜负音相对这批事件音最晚结束时刻的延迟（最后那张牌的声音之后 300 毫秒） */
const RESULT_DELAY_MS = 300;

/** 对局座位与出牌方向：声像换算的输入（match 视图的 players 与 direction，
 * 由入口从 currentMatch 推出，不另收一份座位参数） */
interface MatchSeats {
  /** 全部座位（含我，按出牌顺序；只需 playerId，MatchSeat 可直接赋值） */
  players: ReadonlyArray<{ playerId: string }>;
  /** 当前出牌方向（座位落槽顺序随方向镜像） */
  direction: PlayDirection;
}

/** 座位落边 → 声像：左 −0.6、右 +0.6、上边与我居中（规格丰富度一节） */
const SEAT_SIDE_PAN: Record<TableSeatSide, number> = {
  left: SEAT_PAN_LEFT,
  top: 0,
  right: SEAT_PAN_RIGHT,
};

/**
 * 出牌者 → 视角与声像：fromMe 是不是我自己（音量取谁的基准、播放器要不要
 * 低通），pan 是座位落边的声像——落边用 tableLayout.seatSideForPlayer 的
 * 纯算术换算（落边只跟对手数与方向有关，不依赖量框）。对局数据未到、
 * 出牌者不在座位表时居中 0；我自己出的牌也居中。
 */
function perspective(
  matchSeats: MatchSeats | undefined,
  meId: string,
  playerId: string,
): { fromMe: boolean; pan: number } {
  const fromMe = playerId === meId;
  if (matchSeats === undefined) {
    return { fromMe, pan: 0 };
  }
  const players = matchSeats.players;
  const seatIndex = players.findIndex((seat) => seat.playerId === playerId);
  if (seatIndex < 0) {
    return { fromMe, pan: 0 };
  }
  const meIndexRaw = players.findIndex((seat) => seat.playerId === meId);
  const meIndex = meIndexRaw < 0 ? 0 : meIndexRaw;
  if (seatIndex === meIndex) {
    return { fromMe: true, pan: 0 };
  }
  const side = seatSideForPlayer(
    players.length - 1,
    meIndex,
    seatIndex,
    matchSeats.direction,
  );
  return { fromMe: false, pan: side === undefined ? 0 : SEAT_SIDE_PAN[side] };
}

/**
 * 一条待播的出口：把「造基准项 + 施加视角音量 + 施加扫声像 + applyRichness」
 * 收在一起，各条规则只声明「哪条、延迟多少、谁（视角与声像）、升降多少」
 * ——变体与 ±4% / ±1.5dB 抖动每条固定消耗 3 次随机数，同一段随机序列
 * 输出确定。事件音与提醒音共用这一个出口。
 */
export function emit(
  random: () => number,
  spec: {
    id: SoundId;
    delayMs: number;
    fromMe: boolean;
    pan: number;
    pitchSemitones?: number;
    sweep?: { from: number; to: number };
  },
): PendingSound {
  return applyRichness(
    pendingSound({
      id: spec.id,
      delayMs: spec.delayMs,
      fromMe: spec.fromMe,
      pan: spec.pan,
      pitchSemitones: spec.pitchSemitones,
      sweep: spec.sweep,
    }),
    random,
  );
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
export function eventBatchSounds(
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
    return [emit(random, { id: "cardDeal", delayMs: 0, fromMe: true, pan: 0 })];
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
    const view = perspective(matchSeats, meId, event.playerId);
    const rotationDirection =
      event.card.kind === "number" && event.card.value === 0
        ? rotationFollowing(batch, index)
        : undefined;
    const playedSound = emit(
      random,
      rotationDirection === undefined
        ? {
            id: playedSoundId(event.card, {
              jumpedIn: event.jumpedIn === true,
              stacked: event.stacked === true,
            }),
            delayMs: PLAYED_LAND_DELAY_MS,
            fromMe: view.fromMe,
            pan: view.pan,
            pitchSemitones: stackedPitchSemitones(event.card, event.drawCount),
          }
        : {
            id: "cardPlayRotate",
            delayMs: PLAYED_LAND_DELAY_MS,
            fromMe: view.fromMe,
            pan: 0,
            sweep: rotationSweep(rotationDirection),
          },
    );
    sounds.push(playedSound);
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
    const view = perspective(matchSeats, meId, event.playerId);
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
        emit(random, {
          id: "cardDraw",
          delayMs,
          fromMe: view.fromMe,
          pan: view.pan,
        }),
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
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "colorChosen",
          delayMs: 0,
          fromMe: view.fromMe,
          pan: view.pan,
          pitchSemitones: COLOR_PITCH_SEMITONES[event.color],
        }),
      );
      continue;
    }
    if (event.type === "challenged") {
      // 我是当事一方（发起者或被质疑者）都按我的基准；声像取发起者
      const view = perspective(matchSeats, meId, event.challengerId);
      sounds.push(
        emit(random, {
          id: event.success ? "challengeSuccess" : "challengeFailed",
          delayMs: 0,
          fromMe: view.fromMe || event.accusedId === meId,
          pan: view.pan,
        }),
      );
      continue;
    }
    if (event.type === "uno_called") {
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "unoCalled",
          delayMs: 0,
          fromMe: view.fromMe,
          pan: view.pan,
        }),
      );
      continue;
    }
    if (event.type === "uno_caught") {
      // 抓的人和被罚的人都算当事一方；声像取被罚者的座位边
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "unoCaught",
          delayMs: 0,
          fromMe: view.fromMe || event.byPlayerId === meId,
          pan: view.pan,
          pitchSemitones: view.fromMe ? UNO_CAUGHT_HARSH_PITCH_SEMITONES : 0,
        }),
      );
      continue;
    }
    if (event.type === "uno_catch_failed") {
      const view = perspective(matchSeats, meId, event.byPlayerId);
      sounds.push(
        emit(random, {
          id: "unoCatchFailed",
          delayMs: 0,
          fromMe: view.fromMe,
          pan: view.pan,
        }),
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
    emit(random, {
      id: finished.winnerId === meId ? "matchWon" : "matchLost",
      delayMs: anchorEndMs + RESULT_DELAY_MS,
      fromMe: true,
      pan: 0,
    }),
  ];
}

/**
 * 手牌轮换的扫声像（#41，清单 #15）：正向（顺时针）从左扫到右、反向从右
 * 扫到左，幅度取座位落边的两界（−0.6 ↔ +0.6）；扫动时长由播放器按条目的
 * durationMs 排线性斜坡。#39 的「按座位边定声像」对这条不适用——它的
 * 声像由出牌方向决定。
 */
function rotationSweep(direction: PlayDirection): { from: number; to: number } {
  return direction === "forward"
    ? { from: SEAT_PAN_LEFT, to: SEAT_PAN_RIGHT }
    : { from: SEAT_PAN_RIGHT, to: SEAT_PAN_LEFT };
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
 * 单独到达部分）：四种事件都是延迟 0、一条待播；声像照常按当事玩家的
 * 座位边（手牌轮换例外，声像交给扫动，见下），视角增益按「当事方是不是我」
 * 给定。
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
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "cardDrawEmpty",
          delayMs: 0,
          fromMe: view.fromMe,
          pan: view.pan,
        }),
      );
      continue;
    }
    if (event.type === "skipped") {
      // 跟在它前面最近那条出牌后面的被跳过并入那张牌的复合音，不另响
      if (precededByPlayed(batch, index)) {
        continue;
      }
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "playerSkipped",
          delayMs: 0,
          fromMe: view.fromMe,
          pan: view.pan,
        }),
      );
      continue;
    }
    if (event.type === "hands_swapped") {
      // 我是打出者或对象都按我的基准；声像取打出 7 的人的座位边
      const view = perspective(matchSeats, meId, event.playerId);
      sounds.push(
        emit(random, {
          id: "handsSwapped",
          delayMs: 0,
          fromMe: view.fromMe || event.targetPlayerId === meId,
          pan: view.pan,
        }),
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
        emit(random, {
          id: "handsRotated",
          delayMs: 0,
          fromMe: true,
          pan: 0,
          sweep: rotationSweep(event.direction),
        }),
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
