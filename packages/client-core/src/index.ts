export {
  createRoomClient,
  shouldReconnect,
  type RoomClient,
  type RoomClientOptions,
  type RoomLinkState,
} from "./room.js";
// 协议类型的再出口：依赖方向是 web → client-core → shared，
// web 界面需要的房间类型从这里拿，不直接依赖 @uno/shared。
export type {
  Card,
  Color,
  ErrorMessage,
  HouseRules,
  KickedMessage,
  MatchAction,
  MatchEvent,
  MatchOutcome,
  MatchRanking,
  MatchView,
  PlayDirection,
  RoomSeat,
  RoomSnapshot,
} from "@uno/shared";
// 常量的再出口：web 界面需要的房间与大厅常量从这里拿，不直接依赖 @uno/shared。
export {
  MAX_PLAYERS,
  NICKNAME_MAX_LENGTH,
  NOT_ENOUGH_PLAYERS_TEXT,
  RANDOM_NICKNAME_PREFIX,
  ROOM_CODE_CHARSET,
  ROOM_CODE_LENGTH,
} from "@uno/shared";
export type { CredentialStorage, RoomStorage } from "./storage.js";
export type { Transport, TransportHandler } from "./transport.js";
export { playableCardIds } from "./playableCards.js";
export { createClockSync } from "./clockSync.js";
export type { ClockSync } from "./clockSync.js";
export {
  DEFAULT_BACKOFF_INITIAL_MS,
  DEFAULT_BACKOFF_MAX_MS,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  createUnoClient,
  realClock,
} from "./client.js";
export type {
  BackoffOptions,
  Clock,
  ConnectionStatus,
  UnoClient,
  UnoClientOptions,
} from "./client.js";
