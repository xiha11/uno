import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
} from "./protocol.js";

describe("编码", () => {
  it("心跳编码为 JSON 文本", () => {
    expect(encodeClientMessage({ type: "heartbeat" })).toBe(
      '{"type":"heartbeat"}',
    );
  });

  it("心跳回应编码为 JSON 文本", () => {
    expect(encodeServerMessage({ type: "heartbeat_ack" })).toBe(
      '{"type":"heartbeat_ack"}',
    );
  });

  it("错误编码为带代码和中文说明的 JSON 文本", () => {
    expect(
      encodeServerMessage({
        type: "error",
        code: ERROR_CODES.RATE_LIMITED,
        message: "发送过快",
      }),
    ).toBe('{"type":"error","code":"rate_limited","message":"发送过快"}');
  });
});

describe("解码客户端消息", () => {
  it("合法心跳解码成功", () => {
    expect(decodeClientMessage('{"type":"heartbeat"}')).toEqual({
      ok: true,
      message: { type: "heartbeat" },
    });
  });

  it.each([
    ["不是 JSON", "hello"],
    ["JSON 但不是对象", "42"],
    ["JSON 是数组", '["heartbeat"]'],
    ["JSON 是 null", "null"],
    ["缺少 type 字段", "{}"],
    ["type 不是字符串", '{"type":42}'],
    ["type 未知", '{"type":"nope"}'],
    ["心跳缺 type", '{"message":"heartbeat"}'],
  ])("非法输入（%s）返回失败且不抛异常", (_name, text) => {
    expect(decodeClientMessage(text)).toEqual({ ok: false });
  });
});

describe("解码服务器消息", () => {
  it("合法心跳回应解码成功", () => {
    expect(decodeServerMessage('{"type":"heartbeat_ack"}')).toEqual({
      ok: true,
      message: { type: "heartbeat_ack" },
    });
  });

  it("合法错误解码成功", () => {
    expect(
      decodeServerMessage(
        '{"type":"error","code":"rate_limited","message":"发送过快","extra":1}',
      ),
    ).toEqual({
      ok: true,
      message: { type: "error", code: "rate_limited", message: "发送过快" },
    });
  });

  it.each([
    ["不是 JSON", "x"],
    ["type 未知", '{"type":"heartbeat"}'],
    ["错误缺 code", '{"type":"error","message":"x"}'],
    ["错误 code 为空字符串", '{"type":"error","code":"","message":"x"}'],
    ["错误 code 不是字符串", '{"type":"error","code":1,"message":"x"}'],
    ["错误缺 message", '{"type":"error","code":"rate_limited"}'],
    [
      "错误 message 不是字符串",
      '{"type":"error","code":"rate_limited","message":2}',
    ],
  ])("非法输入（%s）返回失败", (_name, text) => {
    expect(decodeServerMessage(text)).toEqual({ ok: false });
  });
});
