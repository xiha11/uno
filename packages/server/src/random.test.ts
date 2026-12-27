import { describe, expect, it } from "vitest";
import { realRandomSource } from "./random.js";
import { createFakeRandomSource } from "./testing.js";

describe("真随机源", () => {
  it("nextInt 只返回范围内的整数", () => {
    for (let i = 0; i < 1000; i += 1) {
      const value = realRandomSource.nextInt(32);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(32);
      expect(Number.isInteger(value)).toBe(true);
    }
  });

  it("上界无效时抛错而不是返回越界值", () => {
    expect(() => realRandomSource.nextInt(0)).toThrow();
    expect(() => realRandomSource.nextInt(-1)).toThrow();
    expect(() => realRandomSource.nextInt(1.5)).toThrow();
  });
});

describe("假随机源", () => {
  it("同一种子产生同一序列，可复现", () => {
    const first = createFakeRandomSource(42);
    const second = createFakeRandomSource(42);
    const firstSequence = Array.from({ length: 20 }, () => first.nextInt(32));
    const secondSequence = Array.from({ length: 20 }, () => second.nextInt(32));
    expect(firstSequence).toEqual(secondSequence);
  });

  it("不同种子产生不同序列", () => {
    const first = createFakeRandomSource(42);
    const second = createFakeRandomSource(43);
    const firstSequence = Array.from({ length: 20 }, () => first.nextInt(32));
    const secondSequence = Array.from({ length: 20 }, () => second.nextInt(32));
    expect(firstSequence).not.toEqual(secondSequence);
  });

  it("取值覆盖多个不同的数，而不是总返回同一个", () => {
    const random = createFakeRandomSource(1);
    const values = new Set(
      Array.from({ length: 100 }, () => random.nextInt(32)),
    );
    expect(values.size).toBeGreaterThan(1);
  });

  it("上界为 1 时恒返回 0，无效上界抛错", () => {
    const random = createFakeRandomSource(7);
    expect(Array.from({ length: 5 }, () => random.nextInt(1))).toEqual([
      0, 0, 0, 0, 0,
    ]);
    expect(() => random.nextInt(0)).toThrow();
    expect(() => random.nextInt(1.5)).toThrow();
  });
});
