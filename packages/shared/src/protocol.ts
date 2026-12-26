// 线上协议：单条 WebSocket 上的 JSON 文本消息。
// 信封用 type 字段判别；新增消息类型只需给对应方向的联合加一个成员，
// 再在下方校验表里加一条对应的校验函数。

import { COLORS, type Color } from "./cards.js";
import type { MatchEvent, MatchView } from "./match.js";

/** 服务器发给客户端的错误代码，保持稳定，客户端据此分支 */
export const ERROR_CODES = {
  /** 消息结构不合法 */
  INVALID_MESSAGE: "invalid_message",
  /** 发送过快被限速，消息被丢弃 */
  RATE_LIMITED: "rate_limited",
  /** 房间码不存在 */
  ROOM_NOT_FOUND: "room_not_found",
  /** 房间已满 */
  ROOM_FULL: "room_full",
  /** 只有房主可以这样做 */
  NOT_HOST: "not_host",
  /** 房间因长时间空闲已关闭 */
  ROOM_EXPIRED: "room_expired",
  /** 只有在大厅里才能这样做 */
  NOT_IN_LOBBY: "not_in_lobby",
  /** 只有对局结束后才能再来一局 */
  NOT_IN_RESULT: "not_in_result",
  /** 至少需要 2 名玩家才能开始 */
  NOT_ENOUGH_PLAYERS: "not_enough_players",
  /** 房间正在对局，暂时无法加入 */
  ROOM_IN_MATCH: "room_in_match",
  /** 已经在房间里，请先离开当前房间 */
  ALREADY_IN_ROOM: "already_in_room",
  /** 动作不合法，message 按原因区分 */
  ILLEGAL_ACTION: "illegal_action",
} as const;

export type ErrorMessageCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

// 客户端到服务器 ---------------------------------------------------------------

export interface HeartbeatMessage {
  type: "heartbeat";
}

export interface CreateRoomMessage {
  type: "create_room";
  /** 可选昵称；去掉首尾空白后为空时服务器生成随机昵称 */
  nickname?: string;
}

export interface JoinRoomMessage {
  type: "join_room";
  /** 房间码；服务器去掉首尾空白、转成大写后再匹配 */
  roomCode: string;
  nickname?: string;
}

export interface LeaveRoomMessage {
  type: "leave_room";
}

export interface RemoveSeatMessage {
  type: "remove_seat";
  /** 要移出的座位；房主对自己调用等同 leave_room */
  playerId: string;
}

export interface AddAiMessage {
  type: "add_ai";
}

export interface StartMatchMessage {
  type: "start_match";
}

/** 再来一局：仅房主、仅结算；房间带着座位和房规回到大厅 */
export interface RematchMessage {
  type: "rematch";
}

/** 设置房规：仅房主、仅大厅；三个开关都必须是布尔值，缺了或类型不对算结构不合法 */
export interface SetHouseRulesMessage {
  type: "set_house_rules";
  houseRules: HouseRules;
}

// 对局中的动作：形状与规则引擎的 MatchAction 一致，由服务器原样交给 submitAction

export interface PlayMessage {
  type: "play";
  /** 要打出的那张手牌 */
  cardId: string;
}

export interface DrawMessage {
  type: "draw";
}

export interface PlayDrawnMessage {
  type: "play_drawn";
  /** 刚摸到的那张牌 */
  cardId: string;
}

export interface KeepDrawnMessage {
  type: "keep_drawn";
}

/** 选颜色：回应「等待选择」；color 不是四种颜色之一时结构不合法 */
export interface ChooseColorMessage {
  type: "choose_color";
  color: Color;
}

/** 接受摸牌：回应「等待摸牌回应」 */
export interface AcceptDrawMessage {
  type: "accept_draw";
}

/** 质疑：回应由 +4 造成的「等待摸牌回应」，且必须是第一个动作 */
export interface ChallengeMessage {
  type: "challenge";
}

/** 报 UNO：响应窗口内、窗口的出牌者本人宣告只剩一张 */
export interface CallUnoMessage {
  type: "call_uno";
}

/** 抓 UNO：响应窗口内、出牌者以外的玩家举报没报 UNO 的出牌者 */
export interface CatchUnoMessage {
  type: "catch_uno";
  /** 被抓的窗口出牌者 */
  targetPlayerId: string;
}

/** 选换牌对象：打出 7（7/0 换牌房规）后的等待选择阶段，选出要交换手牌的对象 */
export interface ChooseSwapTargetMessage {
  type: "choose_swap_target";
  /** 要交换手牌的对象 */
  targetPlayerId: string;
}

/** 叠加：等待摸牌回应阶段，轮到的玩家出自己的 +2/+4 把累计张数转给下一位 */
export interface StackMessage {
  type: "stack";
  /** 要叠上去的那张手牌（+2 或 +4） */
  cardId: string;
}

/** 重连：用建房或加入时下发的凭据找回自己的座位；凭据为空或不是字符串算结构不合法 */
export interface ReconnectMessage {
  type: "reconnect";
  credential: string;
}

export type ClientMessage =
  | HeartbeatMessage
  | CreateRoomMessage
  | JoinRoomMessage
  | LeaveRoomMessage
  | RemoveSeatMessage
  | AddAiMessage
  | StartMatchMessage
  | RematchMessage
  | SetHouseRulesMessage
  | PlayMessage
  | DrawMessage
  | PlayDrawnMessage
  | KeepDrawnMessage
  | ChooseColorMessage
  | AcceptDrawMessage
  | ChallengeMessage
  | CallUnoMessage
  | CatchUnoMessage
  | ChooseSwapTargetMessage
  | StackMessage
  | ReconnectMessage;

// 服务器到客户端 ---------------------------------------------------------------

export interface HeartbeatAckMessage {
  type: "heartbeat_ack";
}

export interface ErrorMessage {
  type: "error";
  code: ErrorMessageCode;
  /** 中文说明，可直接展示给人看 */
  message: string;
}

// 房间与大厅 -------------------------------------------------------------------

/** 房间状态：大厅、对局中、结算 */
export type RoomState = "lobby" | "match" | "result";

/** 房规；哪些开关存在由规格定，本段只有占位的全关状态 */
export interface HouseRules {
  /** 叠加 */
  stacking: boolean;
  /** 7/0 换牌 */
  sevenZero: boolean;
  /** 跳牌 */
  jumpIn: boolean;
}

/** 快照里的一个座位 */
export interface RoomSeat {
  playerId: string;
  nickname: string;
  isAi: boolean;
  /** 当前是否有活动连接；AI 恒为 true */
  connected: boolean;
  /** 真人处于托管（服务器在替他行动）时为 true；AI 座位恒为 false */
  takeover: boolean;
}

/** 发给每位真人的大厅快照：按本人过滤（you 指向自己），不含任何凭据 */
export interface RoomSnapshot {
  /** 4 位房间码，大写 */
  roomCode: string;
  state: RoomState;
  hostPlayerId: string;
  /** 按加入顺序排列，最多 8 个座位 */
  seats: RoomSeat[];
  houseRules: HouseRules;
  /** 收到这份快照的真人自己 */
  you: { playerId: string };
  /** 对局视图：房间状态是 "match" 时存在，内容按收件人过滤 */
  match?: MatchView;
}

export interface RoomJoinedMessage {
  type: "room_joined";
  /** 匿名重连凭据，只发给本人，不下发给房间里其他人 */
  credential: string;
}

export interface RoomSnapshotMessage {
  type: "room_snapshot";
  room: RoomSnapshot;
  /** 服务器当前时间戳（毫秒）。服务器每条快照都带，客户端用它校准时钟 */
  serverTime?: number;
  /** 当前回合的截止时间戳（服务器时间）；不计时的时候是 null。服务器每条快照都带 */
  turnDeadline?: number | null;
  /**
   * 当前响应窗口的截止时间戳（服务器时间）；没有响应窗口的时候是 null。
   * 服务器每条快照都带，客户端据此显示窗口剩余时间，不用按 3 秒或 2 秒自己估
   */
  windowDeadline?: number | null;
  /**
   * 自上次给这个真人发快照以来发生的对局事件；没有对局或没有新事件时字段不存在。
   * 事件本身是公共信息（摸牌只带张数），不按收件人过滤。
   */
  events?: MatchEvent[];
}

/**
 * 被要求离开房间；随后该连接与房间解绑，可以再次建房或加入。
 * reason 区分原因：removed 是被房主移出，replaced 是同一座位被新连接接管。
 */
export interface KickedMessage {
  type: "kicked";
  reason: "removed" | "replaced";
}

export type ServerMessage =
  | HeartbeatAckMessage
  | ErrorMessage
  | RoomJoinedMessage
  | RoomSnapshotMessage
  | KickedMessage;

// 编码：纯数据消息，JSON.stringify 不会失败 ----------------------------------

export function encodeClientMessage(message: ClientMessage): string {
  return JSON.stringify(message);
}

export function encodeServerMessage(message: ServerMessage): string {
  return JSON.stringify(message);
}

// 解码：结构不合法时返回失败，不抛异常，不产生半成品对象 -----------------------
// 多余字段忽略：旧客户端将来收到新字段不会解析失败。

export type DecodeResult<T> = { ok: true; message: T } | { ok: false };

type Parser<T> = (value: Record<string, unknown>) => T | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function heartbeatParser(): HeartbeatMessage {
  return { type: "heartbeat" };
}

function heartbeatAckParser(): HeartbeatAckMessage {
  return { type: "heartbeat_ack" };
}

function errorParser(value: Record<string, unknown>): ErrorMessage | undefined {
  const { code, message } = value;
  if (
    typeof code !== "string" ||
    code.length === 0 ||
    typeof message !== "string"
  ) {
    return undefined;
  }
  // code 放行任意非空字符串（宽度超出 ErrorMessageCode），
  // 将来新增错误码时旧解码端仍能收到；类型收窄是协议契约层面的事。
  return { type: "error", code: code as ErrorMessageCode, message };
}

/** 可选字符串字段：缺省合法；存在但不是字符串时结构不合法 */
function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

/** 有限数字：时间戳只能是有限数，Infinity、NaN、字符串都不要 */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function createRoomParser(
  value: Record<string, unknown>,
): CreateRoomMessage | undefined {
  const { nickname } = value;
  if (!isOptionalString(nickname)) {
    return undefined;
  }
  const message: CreateRoomMessage = { type: "create_room" };
  if (nickname !== undefined) {
    message.nickname = nickname;
  }
  return message;
}

function joinRoomParser(
  value: Record<string, unknown>,
): JoinRoomMessage | undefined {
  const { roomCode, nickname } = value;
  if (typeof roomCode !== "string" || !isOptionalString(nickname)) {
    return undefined;
  }
  const message: JoinRoomMessage = { type: "join_room", roomCode };
  if (nickname !== undefined) {
    message.nickname = nickname;
  }
  return message;
}

function roomJoinedParser(
  value: Record<string, unknown>,
): RoomJoinedMessage | undefined {
  const { credential } = value;
  if (typeof credential !== "string" || credential.length === 0) {
    return undefined;
  }
  return { type: "room_joined", credential };
}

const ROOM_STATES: readonly string[] = ["lobby", "match", "result"];

function isHouseRules(value: unknown): value is HouseRules {
  return (
    isRecord(value) &&
    typeof value.stacking === "boolean" &&
    typeof value.sevenZero === "boolean" &&
    typeof value.jumpIn === "boolean"
  );
}

function seatParser(value: unknown): RoomSeat | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { playerId, nickname, isAi, connected, takeover } = value;
  if (
    typeof playerId !== "string" ||
    typeof nickname !== "string" ||
    typeof isAi !== "boolean" ||
    typeof connected !== "boolean" ||
    typeof takeover !== "boolean"
  ) {
    return undefined;
  }
  return { playerId, nickname, isAi, connected, takeover };
}

/**
 * 对局视图的宽松校验：只要求非空对象且不是数组，不逐字段校验，
 * 内容原样放行。规则线之后还会给 MatchView 加字段，协议层不跟着改。
 */
function matchViewParser(value: unknown): MatchView | undefined {
  if (!isRecord(value) || Object.keys(value).length === 0) {
    return undefined;
  }
  // 放行未知字段，所以经 unknown 收窄：协议契约层面的事，同 state 的处理
  return value as unknown as MatchView;
}

function roomSnapshotParser(
  value: Record<string, unknown>,
): RoomSnapshotMessage | undefined {
  const room = value.room;
  if (!isRecord(room)) {
    return undefined;
  }
  const { roomCode, state, hostPlayerId, seats, houseRules, you, match } = room;
  if (
    typeof roomCode !== "string" ||
    typeof state !== "string" ||
    typeof hostPlayerId !== "string" ||
    !Array.isArray(seats) ||
    !isHouseRules(houseRules) ||
    !isRecord(you) ||
    typeof you.playerId !== "string"
  ) {
    return undefined;
  }
  if (!ROOM_STATES.includes(state)) {
    return undefined;
  }
  const parsedSeats: RoomSeat[] = [];
  for (const seat of seats) {
    const parsedSeat = seatParser(seat);
    if (parsedSeat === undefined) {
      return undefined;
    }
    parsedSeats.push(parsedSeat);
  }
  const snapshotRoom: RoomSnapshot = {
    roomCode,
    // state 已在 ROOM_STATES 里校验，收窄是协议契约层面的事
    state: state as RoomState,
    hostPlayerId,
    seats: parsedSeats,
    houseRules: {
      stacking: houseRules.stacking,
      sevenZero: houseRules.sevenZero,
      jumpIn: houseRules.jumpIn,
    },
    you: { playerId: you.playerId },
  };
  if (match !== undefined) {
    const parsedMatch = matchViewParser(match);
    if (parsedMatch === undefined) {
      return undefined;
    }
    snapshotRoom.match = parsedMatch;
  }
  const message: RoomSnapshotMessage = {
    type: "room_snapshot",
    room: snapshotRoom,
  };
  // 时间字段：存在时必须是有限数字（turnDeadline、windowDeadline 还可以是
  // null 表示不计时/没有响应窗口）；缺失放行——解码端对没有这些字段的
  // 旧格式快照保持兼容
  if (value.serverTime !== undefined) {
    if (!isFiniteNumber(value.serverTime)) {
      return undefined;
    }
    message.serverTime = value.serverTime;
  }
  if (value.turnDeadline !== undefined) {
    if (value.turnDeadline !== null && !isFiniteNumber(value.turnDeadline)) {
      return undefined;
    }
    message.turnDeadline = value.turnDeadline;
  }
  if (value.windowDeadline !== undefined) {
    if (
      value.windowDeadline !== null &&
      !isFiniteNumber(value.windowDeadline)
    ) {
      return undefined;
    }
    message.windowDeadline = value.windowDeadline;
  }
  // 事件列表宽松校验：是数组即放行，不逐项校验（规则线之后还会增加事件类型）
  if (value.events !== undefined) {
    if (!Array.isArray(value.events)) {
      return undefined;
    }
    message.events = value.events as MatchEvent[];
  }
  return message;
}

// 每个方向一张表：type 字面量 → 校验并构造消息。加类型即加条目。
// 表用 Map 而不是普通对象：查表不走原型链，type 是 __proto__、constructor、
// toString 这类原型成员名时查不到，按未知消息拒绝，不会把原型上的函数当解析器调用。
function leaveRoomParser(): LeaveRoomMessage {
  return { type: "leave_room" };
}

function removeSeatParser(
  value: Record<string, unknown>,
): RemoveSeatMessage | undefined {
  const { playerId } = value;
  if (typeof playerId !== "string") {
    return undefined;
  }
  return { type: "remove_seat", playerId };
}

function addAiParser(): AddAiMessage {
  return { type: "add_ai" };
}

function startMatchParser(): StartMatchMessage {
  return { type: "start_match" };
}

function rematchParser(): RematchMessage {
  return { type: "rematch" };
}

function setHouseRulesParser(
  value: Record<string, unknown>,
): SetHouseRulesMessage | undefined {
  const { houseRules } = value;
  // 三个开关都必须是布尔值（缺了或类型不对都不行）：规则引擎按这份房规开局
  if (!isHouseRules(houseRules)) {
    return undefined;
  }
  return {
    type: "set_house_rules",
    houseRules: {
      stacking: houseRules.stacking,
      sevenZero: houseRules.sevenZero,
      jumpIn: houseRules.jumpIn,
    },
  };
}

function playParser(value: Record<string, unknown>): PlayMessage | undefined {
  const { cardId } = value;
  if (typeof cardId !== "string") {
    return undefined;
  }
  return { type: "play", cardId };
}

function drawParser(): DrawMessage {
  return { type: "draw" };
}

function playDrawnParser(
  value: Record<string, unknown>,
): PlayDrawnMessage | undefined {
  const { cardId } = value;
  if (typeof cardId !== "string") {
    return undefined;
  }
  return { type: "play_drawn", cardId };
}

function keepDrawnParser(): KeepDrawnMessage {
  return { type: "keep_drawn" };
}

function chooseColorParser(
  value: Record<string, unknown>,
): ChooseColorMessage | undefined {
  const { color } = value;
  // 颜色必须在四种颜色里：规则引擎对未知颜色会抛错，在协议层挡住
  if (typeof color !== "string" || !COLORS.includes(color as Color)) {
    return undefined;
  }
  return { type: "choose_color", color: color as Color };
}

function acceptDrawParser(): AcceptDrawMessage {
  return { type: "accept_draw" };
}

function challengeParser(): ChallengeMessage {
  return { type: "challenge" };
}

function callUnoParser(): CallUnoMessage {
  return { type: "call_uno" };
}

function catchUnoParser(
  value: Record<string, unknown>,
): CatchUnoMessage | undefined {
  const { targetPlayerId } = value;
  if (typeof targetPlayerId !== "string") {
    return undefined;
  }
  return { type: "catch_uno", targetPlayerId };
}

function chooseSwapTargetParser(
  value: Record<string, unknown>,
): ChooseSwapTargetMessage | undefined {
  const { targetPlayerId } = value;
  if (typeof targetPlayerId !== "string") {
    return undefined;
  }
  return { type: "choose_swap_target", targetPlayerId };
}

function stackParser(value: Record<string, unknown>): StackMessage | undefined {
  const { cardId } = value;
  if (typeof cardId !== "string") {
    return undefined;
  }
  return { type: "stack", cardId };
}

function reconnectParser(
  value: Record<string, unknown>,
): ReconnectMessage | undefined {
  const { credential } = value;
  // 凭据与非空校验和 room_joined 的 credential 同一套写法
  if (typeof credential !== "string" || credential.length === 0) {
    return undefined;
  }
  return { type: "reconnect", credential };
}

const KICKED_REASONS: readonly string[] = ["removed", "replaced"];

function kickedParser(
  value: Record<string, unknown>,
): KickedMessage | undefined {
  const { reason } = value;
  if (typeof reason !== "string" || !KICKED_REASONS.includes(reason)) {
    return undefined;
  }
  // reason 已在两种取值里校验过，收窄是协议契约层面的事
  return { type: "kicked", reason: reason as KickedMessage["reason"] };
}

const CLIENT_PARSERS = new Map<string, Parser<ClientMessage>>([
  ["heartbeat", heartbeatParser],
  ["create_room", createRoomParser],
  ["join_room", joinRoomParser],
  ["leave_room", leaveRoomParser],
  ["remove_seat", removeSeatParser],
  ["add_ai", addAiParser],
  ["start_match", startMatchParser],
  ["rematch", rematchParser],
  ["set_house_rules", setHouseRulesParser],
  ["play", playParser],
  ["draw", drawParser],
  ["play_drawn", playDrawnParser],
  ["keep_drawn", keepDrawnParser],
  ["choose_color", chooseColorParser],
  ["accept_draw", acceptDrawParser],
  ["challenge", challengeParser],
  ["call_uno", callUnoParser],
  ["catch_uno", catchUnoParser],
  ["choose_swap_target", chooseSwapTargetParser],
  ["stack", stackParser],
  ["reconnect", reconnectParser],
]);

const SERVER_PARSERS = new Map<string, Parser<ServerMessage>>([
  ["heartbeat_ack", heartbeatAckParser],
  ["error", errorParser],
  ["room_joined", roomJoinedParser],
  ["room_snapshot", roomSnapshotParser],
  ["kicked", kickedParser],
]);

function decode<T>(
  text: string,
  parsers: Map<string, Parser<T>>,
): DecodeResult<T> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (!isRecord(value) || typeof value.type !== "string") {
    return { ok: false };
  }
  const parser = parsers.get(value.type);
  if (parser === undefined) {
    return { ok: false };
  }
  const message = parser(value);
  return message === undefined ? { ok: false } : { ok: true, message };
}

export function decodeClientMessage(text: string): DecodeResult<ClientMessage> {
  return decode(text, CLIENT_PARSERS);
}

export function decodeServerMessage(text: string): DecodeResult<ServerMessage> {
  return decode(text, SERVER_PARSERS);
}
