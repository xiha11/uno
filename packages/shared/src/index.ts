export {
  ERROR_CODES,
  type ClientMessage,
  type DecodeResult,
  type ErrorMessage,
  type ErrorMessageCode,
  type HeartbeatAckMessage,
  type HeartbeatMessage,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
} from "./protocol.js";
