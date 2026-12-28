// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 假对局的数据与本地状态机（纯函数，不发网络请求）。
// 牌用项目真实类型（Card / Color / PlayDirection 来自 @uno/client-core），id 格式与
// createDeck 一致（red-5-1、wild-3）；牌面文案复用 cardFaceLabel。
import type { Card, Color, PlayDirection } from "@uno/client-core";
import { cardFaceLabel, COLOR_NAMES } from "../cardFaceLabel";

export const ME_ID = "me";
/** 当前玩家座位牌上显示的回合计时秒数（假数据，不倒数） */
export const TURN_SECONDS = 15;
/** 弃牌堆最多画最近几张 */
export const DISCARD_VISIBLE = 5;

export type VariantKey = "A" | "B" | "C";
export type AvatarStyle = "monster" | "face" | "initial";
export type ViewportKey = "phone" | "small" | "desktop" | "fill";
export type TurnSetting = "me" | "opponent";

/** 工具栏里的「场景」：改动它会重新发牌（人数、手牌数）或只改回合/可出性 */
export interface SceneSettings {
  players: number;
  handCount: number;
  turn: TurnSetting;
  noPlayable: boolean;
}

export interface CreateMatchOptions extends SceneSettings {
  /** 开局就打开万能牌的选色弹层（截图用） */
  openColorPick?: boolean;
  /** 开局就摸一张（截图用：进入「打出摸到的牌 / 保留」的等待阶段，操作区出现「保留」） */
  drawFirst?: boolean;
}

export interface Player {
  id: string;
  nickname: string;
  handCount: number;
  isHost: boolean;
  takeover: boolean;
}

export interface Hint {
  text: string;
  /** 每次新提示递增；界面用它重置 2.5 秒计时 */
  epoch: number;
}

/** 阶段占位按钮（跳牌、叠加、质疑、报 UNO 等不做真实流程，点了没反应） */
export interface PlaceholderButton {
  key: string;
  label: string;
}

export interface MatchState {
  /** players[0] 是我；下标顺序即出牌顺序 */
  players: ReadonlyArray<Player>;
  /** 我的手牌（已按颜色分组、组内按数字排好） */
  hand: ReadonlyArray<Card>;
  /** 摸牌堆，末尾是顶；长度即剩余张数 */
  deck: ReadonlyArray<Card>;
  /** 弃牌历史，末尾是顶 */
  discard: ReadonlyArray<Card>;
  currentPlayerId: string;
  direction: PlayDirection;
  currentColor: Color;
  /** 已改为单击即出，字段只为 B/C 变体保留（恒为 undefined） */
  selectedId: string | undefined;
  /** 刚摸到的牌：等待「打出 / 保留」阶段只有这张可出；操作区据此显示「保留」 */
  drawnCardId: string | undefined;
  /** 等待选色的万能牌/+4：已离开手牌，选色后才落进弃牌堆 */
  colorPickFor: Card | undefined;
  /** 工具栏「无可出的牌」开关 */
  forcedNoPlayable: boolean;
  hint: Hint | undefined;
  /** 最近动作，最多 2 行，新的在后 */
  recentActions: ReadonlyArray<string>;
}

// ===== 牌堆 =====

const COLORS: ReadonlyArray<Color> = ["red", "yellow", "green", "blue"];

/** 与 @uno/shared 的 createDeck 同构的 108 张牌（原型不直接依赖 shared） */
function buildDeck(): Card[] {
  const deck: Card[] = [];
  const ordinals = new Map<string, number>();
  const add = (base: string, card: Card): void => {
    const ordinal = (ordinals.get(base) ?? 0) + 1;
    ordinals.set(base, ordinal);
    deck.push({ ...card, id: `${base}-${ordinal}` });
  };
  for (const color of COLORS) {
    for (let value = 0; value <= 9; value += 1) {
      add(`${color}-${value}`, { id: "", kind: "number", color, value });
      if (value > 0) {
        add(`${color}-${value}`, { id: "", kind: "number", color, value });
      }
    }
    for (const kind of ["skip", "reverse", "draw_two"] as const) {
      add(`${color}-${kind}`, { id: "", kind, color });
      add(`${color}-${kind}`, { id: "", kind, color });
    }
  }
  for (let ordinal = 1; ordinal <= 4; ordinal += 1) {
    deck.push({ id: `wild-${ordinal}`, kind: "wild" });
    deck.push({ id: `wild_draw_four-${ordinal}`, kind: "wild_draw_four" });
  }
  return deck;
}

/** FNV-1a：把字符串散成 32 位无符号整数（牌 id → 弃牌偏转角、玩家 id → 头像） */
export function hashString(text: string): number {
  let hash = 2166136261;
  for (const ch of text) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** mulberry32：按场景种子洗牌，同一场景刷新后手牌不变（截图可复现） */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swapped = result[i];
    result[i] = result[j];
    result[j] = swapped;
  }
  return result;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

const COLOR_ORDER: Record<Color, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  blue: 3,
};

function sortKey(card: Card): [number, number] {
  switch (card.kind) {
    case "number":
      return [COLOR_ORDER[card.color], card.value];
    case "skip":
      return [COLOR_ORDER[card.color], 10];
    case "reverse":
      return [COLOR_ORDER[card.color], 11];
    case "draw_two":
      return [COLOR_ORDER[card.color], 12];
    case "wild":
      return [4, 0];
    case "wild_draw_four":
      return [4, 1];
  }
}

/** 手牌排序：按颜色分组（红黄绿蓝），组内数字在前按数值排，万能牌最后 */
export function sortHand(cards: ReadonlyArray<Card>): Card[] {
  return [...cards].sort((a, b) => {
    const keyA = sortKey(a);
    const keyB = sortKey(b);
    return keyA[0] - keyB[0] || keyA[1] - keyB[1] || a.id.localeCompare(b.id);
  });
}

/** 万能牌 / +4（没有颜色的两种牌） */
export type WildCard = Extract<Card, { kind: "wild" | "wild_draw_four" }>;

export function isWild(card: Card): card is WildCard {
  return card.kind === "wild" || card.kind === "wild_draw_four";
}

function hasColor(card: Card): card is Exclude<Card, WildCard> {
  return !isWild(card);
}

function sameFace(a: Card, b: Card): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === "number" && b.kind === "number") {
    return a.value === b.value;
  }
  return a.kind === "skip" || a.kind === "reverse" || a.kind === "draw_two";
}

/** 弃牌堆里某张牌的偏转角与位移：由牌 id 哈希算出，固定不变 */
export function discardScatter(cardId: string): {
  rotateDeg: number;
  dx: number;
  dy: number;
} {
  const hash = hashString(cardId);
  const unit = (value: number) => (value % 1000) / 1000;
  const signed = (value: number) => unit(value) * 2 - 1;
  return {
    rotateDeg: signed(hash) * 24,
    dx: signed(Math.floor(hash / 1000)) * 6,
    dy: signed(Math.floor(hash / 1000 / 1000)) * 6,
  };
}

// ===== 发牌 =====

/** 手里没有满足条件的牌时，从牌堆余牌里换一张进来 */
function ensureInHand(
  hand: Card[],
  rest: Card[],
  matches: (card: Card) => boolean,
): void {
  if (hand.some(matches)) {
    return;
  }
  const index = rest.findIndex(matches);
  if (index < 0) {
    return;
  }
  const swapped = hand[hand.length - 1];
  hand[hand.length - 1] = rest[index];
  rest[index] = swapped;
}

const NICKNAMES = [
  "阿狸",
  "Bob",
  "小北",
  "Luna",
  "老王",
  "Momo",
  "七七",
  "布丁",
  "Nana",
];

/** 生成一局假对局：我 + 若干对手；第一个对手是房主，第二个托管中，最后一个只剩 1 张（UNO!） */
export function createMatch(options: CreateMatchOptions): MatchState {
  const playerCount = clampInt(options.players, 2, 8);
  const handCount = clampInt(options.handCount, 1, 30);
  const random = mulberry32(
    playerCount * 1000 + handCount * 10 + (options.turn === "me" ? 1 : 0),
  );
  const deck = shuffle(buildDeck(), random);
  const hand = deck.slice(0, handCount);
  const rest = deck.slice(handCount);
  // 保证演示得到选色弹层：手里至少一张万能牌
  ensureInHand(hand, rest, isWild);
  const top = rest.splice(
    rest.findIndex((card) => card.kind === "number"),
    1,
  )[0];
  if (top.kind === "number") {
    // 保证默认场景有可出的牌：同色、同数字各至少一张
    ensureInHand(
      hand,
      rest,
      (card) => hasColor(card) && card.color === top.color,
    );
    ensureInHand(
      hand,
      rest,
      (card) => card.kind === "number" && card.value === top.value,
    );
  }
  const history: Card[] = [];
  while (history.length < 3) {
    const index = rest.findIndex((card) => card.kind === "number");
    history.push(...rest.splice(index, 1));
  }
  const opponents: Player[] = NICKNAMES.slice(0, playerCount - 1).map(
    (nickname, index) => {
      const id = `p${index + 1}`;
      const last = index === playerCount - 2;
      return {
        id,
        nickname,
        handCount: last ? 1 : 3 + (hashString(id) % 6),
        isHost: index === 0,
        takeover: index === 1,
      };
    },
  );
  const heldByOpponents = opponents.reduce(
    (sum, player) => sum + player.handCount,
    0,
  );
  const players: Player[] = [
    {
      id: ME_ID,
      nickname: "我",
      handCount: hand.length,
      isHost: false,
      takeover: false,
    },
    ...opponents,
  ];
  let state: MatchState = {
    players,
    hand: sortHand(hand),
    deck: rest.slice(heldByOpponents),
    discard: [...history, top],
    currentPlayerId:
      options.turn === "me" ? ME_ID : (opponents[0]?.id ?? ME_ID),
    direction: "forward",
    currentColor: top.kind === "number" ? top.color : "red",
    selectedId: undefined,
    drawnCardId: undefined,
    colorPickFor: undefined,
    forcedNoPlayable: options.noPlayable,
    hint: undefined,
    recentActions: [
      `${opponents[0]?.nickname ?? "对手"} 摸了一张牌`,
      `${opponents[opponents.length - 1]?.nickname ?? "对手"} 打出 ${cardFaceLabel(history[history.length - 1])}`,
    ],
  };
  if (options.openColorPick) {
    const wild = state.hand.find(isWild);
    if (wild !== undefined) {
      state = clickCard(state, wild.id);
    }
  }
  if (options.drawFirst) {
    state = drawCard(state);
  }
  return state;
}

// ===== 查询 =====

export function isMyTurn(state: MatchState): boolean {
  return state.currentPlayerId === ME_ID;
}

export function topCard(state: MatchState): Card | undefined {
  return state.discard[state.discard.length - 1];
}

/** 这张牌我现在能不能出：轮到我、没开「无可出的牌」、没在选色，且颜色/牌面与弃牌堆顶匹配或是万能牌；刚摸到牌的等待阶段只有摸到的那张可出 */
export function isPlayable(state: MatchState, card: Card): boolean {
  if (!isMyTurn(state) || state.forcedNoPlayable || state.colorPickFor) {
    return false;
  }
  if (state.drawnCardId !== undefined) {
    return card.id === state.drawnCardId;
  }
  if (isWild(card)) {
    return true;
  }
  const top = topCard(state);
  return (
    card.color === state.currentColor ||
    (top !== undefined && sameFace(top, card))
  );
}

export function playableIds(state: MatchState): ReadonlySet<string> {
  return new Set(
    state.hand.filter((card) => isPlayable(state, card)).map((card) => card.id),
  );
}

export function canPlayAny(state: MatchState): boolean {
  return state.hand.some((card) => isPlayable(state, card));
}

/** 轮到我且无可出的牌时，摸牌堆上方显示「点击摸牌」 */
export function shouldShowDrawHint(state: MatchState): boolean {
  return (
    isMyTurn(state) &&
    !state.colorPickFor &&
    !canPlayAny(state) &&
    state.deck.length > 0
  );
}

/** 弃牌堆最近几张（最多 DISCARD_VISIBLE） */
export function visibleDiscard(
  state: MatchState,
  count: number = DISCARD_VISIBLE,
): ReadonlyArray<Card> {
  return state.discard.slice(-count);
}

/** 阶段占位按钮：轮到对手时显示「UNO!」和「抓 XX 没报 UNO」，点了没反应 */
export function placeholderButtons(
  state: MatchState,
): ReadonlyArray<PlaceholderButton> {
  if (isMyTurn(state)) {
    return [];
  }
  const unoPlayer = state.players.find(
    (player) => player.id !== ME_ID && player.handCount === 1,
  );
  return [
    { key: "uno", label: "UNO!" },
    ...(unoPlayer === undefined
      ? []
      : [{ key: "catch", label: `抓 ${unoPlayer.nickname} 没报 UNO` }]),
  ];
}

/** 工具栏一行状态摘要 */
export function statusSummary(state: MatchState): string {
  return `手牌 ${state.hand.length} 张 · 弃牌堆 ${state.discard.length} 张 · 摸牌堆 ${state.deck.length} 张`;
}

// ===== 状态迁移（全部是纯函数） =====

function withHint(state: MatchState, text: string): MatchState {
  return { ...state, hint: { text, epoch: (state.hint?.epoch ?? 0) + 1 } };
}

function pushRecent(recent: ReadonlyArray<string>, line: string): string[] {
  return [...recent, line].slice(-2);
}

function syncMe(state: MatchState): Player[] {
  const [me, ...others] = state.players;
  return [{ ...me, handCount: state.hand.length }, ...others];
}

function playToDiscard(
  state: MatchState,
  card: Card,
  color: Color,
): MatchState {
  const hand = state.hand.filter((item) => item.id !== card.id);
  return {
    ...state,
    hand,
    players: syncMe({ ...state, hand }),
    discard: [...state.discard, card],
    currentColor: color,
    selectedId: undefined,
    drawnCardId: undefined,
    colorPickFor: undefined,
    hint: undefined,
    recentActions: pushRecent(
      state.recentActions,
      `我 打出 ${cardFaceLabel(card, isWild(card) ? color : undefined)}${isWild(card) ? `（${COLOR_NAMES[color]}）` : ""}`,
    ),
  };
}

/**
 * 点手牌：单击即出。
 * 点可出的牌 = 直接打出（万能牌/+4 离开手牌进入选色等待，选色后落进弃牌堆）；
 * 刚摸到牌的等待阶段只有摸到的那张可出，点它即打出；
 * 点不可出的牌 = 提示（没轮到我 / 这张牌现在不能出）。
 */
export function clickCard(state: MatchState, cardId: string): MatchState {
  if (state.colorPickFor) {
    return state;
  }
  const card = state.hand.find((item) => item.id === cardId);
  if (card === undefined) {
    return state;
  }
  if (!isPlayable(state, card)) {
    return withHint(state, isMyTurn(state) ? "这张牌现在不能出" : "还没轮到你");
  }
  if (isWild(card)) {
    const hand = state.hand.filter((item) => item.id !== cardId);
    return {
      ...state,
      hand,
      players: syncMe({ ...state, hand }),
      selectedId: undefined,
      drawnCardId: undefined,
      colorPickFor: card,
      hint: undefined,
    };
  }
  return playToDiscard(state, card, card.color);
}

/** 点牌桌空白处：单击即出后没有选中可取消，保留接口、不改变状态 */
export function clickTable(state: MatchState): MatchState {
  return state;
}

/** 摸一张（摸牌堆已洗过，取顶即随机）：进入手牌，进入「打出 / 保留」等待阶段 */
export function drawCard(state: MatchState): MatchState {
  if (!isMyTurn(state) || state.colorPickFor || state.deck.length === 0) {
    return state;
  }
  const drawn = state.deck[state.deck.length - 1];
  const hand = sortHand([...state.hand, drawn]);
  return {
    ...state,
    hand,
    players: syncMe({ ...state, hand }),
    deck: state.deck.slice(0, -1),
    selectedId: undefined,
    drawnCardId: drawn.id,
    hint: undefined,
    recentActions: pushRecent(state.recentActions, "我 摸了一张牌"),
  };
}

/** 保留刚摸的牌：结束「打出 / 保留」等待阶段 */
export function keepDrawn(state: MatchState): MatchState {
  return { ...state, selectedId: undefined, drawnCardId: undefined };
}

/** 选色：这张万能牌落进弃牌堆并更新当前颜色 */
export function chooseColor(state: MatchState, color: Color): MatchState {
  if (state.colorPickFor === undefined) {
    return state;
  }
  return playToDiscard(state, state.colorPickFor, color);
}

/** 取消选色：这张牌回到手牌 */
export function cancelColorPick(state: MatchState): MatchState {
  if (state.colorPickFor === undefined) {
    return state;
  }
  const hand = sortHand([...state.hand, state.colorPickFor]);
  return {
    ...state,
    hand,
    players: syncMe({ ...state, hand }),
    colorPickFor: undefined,
  };
}

/** 提示到时清除；epoch 不一致说明已被新提示替换 */
export function clearHint(state: MatchState, epoch: number): MatchState {
  return state.hint?.epoch === epoch ? { ...state, hint: undefined } : state;
}

/** 工具栏切换「轮到我 / 轮到对手」：对手指我下家 */
export function setTurn(state: MatchState, turn: TurnSetting): MatchState {
  return {
    ...cancelColorPick(state),
    currentPlayerId: turn === "me" ? ME_ID : (state.players[1]?.id ?? ME_ID),
    selectedId: undefined,
    drawnCardId: undefined,
    hint: undefined,
  };
}

/** 工具栏「无可出的牌」开关 */
export function setNoPlayable(
  state: MatchState,
  noPlayable: boolean,
): MatchState {
  return { ...state, forcedNoPlayable: noPlayable, hint: undefined };
}
