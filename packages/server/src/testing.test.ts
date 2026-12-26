import { describe, expect, it } from "vitest";
import { createFakeClock } from "./testing.js";

// 假时钟自身的语义测试：advance 按到期顺序触发，回调里取消、新排定时器都生效。

describe("假时钟", () => {
  it("advance 把时钟拨到目标时刻，到期的定时器按到期顺序触发", () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    clock.setTimeout(() => fired.push("后"), 20);
    clock.setTimeout(() => fired.push("先"), 10);
    clock.advance(20);
    expect(fired).toEqual(["先", "后"]);
    expect(clock.now()).toBe(20);
  });

  it("同一批到期的定时器，前面回调里取消的后面不再触发", () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    const cancelLater = clock.setTimeout(() => fired.push("被取消"), 20);
    clock.setTimeout(() => {
      fired.push("取消者");
      cancelLater();
    }, 10);
    clock.advance(20);
    expect(fired).toEqual(["取消者"]);
  });

  it("前面回调取消后面的定时器后重排，只有重排的版本触发", () => {
    const clock = createFakeClock();
    const fired: number[] = [];
    const cancel = clock.setTimeout(() => fired.push(1), 20);
    clock.setTimeout(() => {
      cancel();
      clock.setTimeout(() => fired.push(2), 15); // 10 + 15 = 25ms，在本批之外
    }, 10);
    clock.advance(20);
    // 旧定时器（到期 20ms）已被回调取消，不再触发
    expect(fired).toEqual([]);
    clock.advance(5);
    expect(fired).toEqual([2]);
  });

  it("回调里新排的定时器若在同一次 advance 范围内也会触发", () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    clock.setTimeout(() => {
      fired.push("外层");
      clock.setTimeout(() => fired.push("内层"), 5);
    }, 10);
    clock.advance(20);
    expect(fired).toEqual(["外层", "内层"]);
  });

  it("没有到期的定时器不触发，advance 之后再取消则永不触发", () => {
    const clock = createFakeClock();
    const fired: string[] = [];
    const cancel = clock.setTimeout(() => fired.push("a"), 50);
    clock.advance(10);
    cancel();
    clock.advance(100);
    expect(fired).toEqual([]);
    expect(clock.now()).toBe(110);
  });
});
