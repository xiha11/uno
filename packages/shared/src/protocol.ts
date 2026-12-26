// 线上协议：单条 WebSocket 上的 JSON 文本消息。
// 信封用 type 字段判别；新增消息类型只需给对应方向的联合加一个成员，
// 再在下方校验表里加一条对应的校验函数。

/** 服务器发给客户端的错误代码，保持稳定，客户端据此分支 */
export const ERROR_CODES = {
  /** 消息结构不合法 */
  INVALID_MESSAGE: "invalid_message",
  /** 发送过快被限速，消息被丢弃 */
  RATE_LIMITED: "rate_limited",
} as const;

export type ErrorMessageCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

// 客户端到服务器 ---------------------------------------------------------------

export interface HeartbeatMessage {
  type: "heartbeat";
}

export type ClientMessage = HeartbeatMessage;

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

export type ServerMessage = HeartbeatAckMessage | ErrorMessage;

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

// 每个方向一张表：type 字面量 → 校验并构造消息。加类型即加条目。
const CLIENT_PARSERS: Record<string, Parser<ClientMessage>> = {
  heartbeat: heartbeatParser,
};

const SERVER_PARSERS: Record<string, Parser<ServerMessage>> = {
  heartbeat_ack: heartbeatAckParser,
  error: errorParser,
};

function decode<T>(
  text: string,
  parsers: Record<string, Parser<T>>,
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
  const parser = parsers[value.type];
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
