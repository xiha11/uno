// 牌的落地：一张牌打出后对局怎么走——产生 played 事件、更新当前颜色，打开
// 响应窗口或直接结算效果；含等待摸牌回应阶段的构造与「从手里移除那张牌、
// 让它落地」的公共收尾。牌的落地由各出牌动作经 removeAndLandCard 调用。

import type { Card, Color } from "../cards.js";
import {
  hasColorCardBeforePlay,
  isActionCard,
  isNumberOrActionCard,
  isWildCard,
} from "./cardRules.js";
import { resolveActionCard } from "./effects.js";
import {
  nextState,
  type MatchResult,
  type MatchState,
  type PendingDrawFour,
  type PendingWindow,
} from "./state.js";
import { rankingsOf, stepFrom } from "./stateOps.js";
import type { MatchEvent } from "./types.js";

/**
 * 打开响应窗口：牌已上弃牌堆顶、当前颜色已更新，阶段变为「响应窗口」，
 * 出牌者仍轮到（下一位不能行动）。窗口里可以报 UNO、抓 UNO，跳牌房规开启
 * 且窗口对应的牌是数字牌/功能牌时还能跳牌；窗口关闭后才结算这张牌的效果
 * （待结算的内容记录在 window 里）。window.actorIndex 是出牌者的座位下标
 * （跳牌时是跳入者，普通打出时与轮到的座位相同）。events 是这次提交已经
 * 产生的事件（通常带 played；7/0 换牌时还有换牌事件），原样作为结果事件。
 */
export function openResponseWindow(
  state: MatchState,
  card: Card,
  hands: Card[][],
  discardPile: Card[],
  events: MatchEvent[],
  window: Omit<PendingWindow, "unoPending">,
): MatchResult {
  // 走到这里的是数字牌和功能牌（万能牌/+4 的窗口在 chooseColor 里打开），
  // 都带颜色；无色牌不会出现在这个分支
  const nextColor = "color" in card ? card.color : state.currentColor;
  // 有 UNO 要报的响应窗口的条件：这次出牌打出之后手牌正好剩 1 张，且不是换牌那次出牌
  const unoPending =
    (hands[window.actorIndex] ?? []).length === 1 && !window.suppressUno;
  return {
    ok: true,
    match: nextState(state, {
      phase: "response_window",
      hands,
      drawPile: [...state.drawPile],
      discardPile,
      // 窗口的出牌者仍轮到（下一位不能行动）；跳牌时轮次转到跳入者
      currentPlayerIndex: window.actorIndex,
      currentColor: nextColor,
      responseWindow: { ...window, unoPending },
    }),
    events,
  };
}

/**
 * 进入等待摸牌回应：轮到 actorIndex 的下一位，他带着累计 drawCount 张
 * （+4 造成时带质疑判定依据 drawFour，+2 造成时是 null）。开启叠加的 +2 落地、
 * +4 选完颜色、响应窗口关闭后结算 +4/+2 共用这一个构造。currentColor 是回应
 * 阶段的当前颜色（+2 是这张牌的颜色；+4 是打出者选的颜色，窗口结算时状态里
 * 已经是它，原样传入）。
 */
export function enterDrawResponse(
  state: MatchState,
  hands: Card[][],
  discardPile: Card[],
  actorIndex: number,
  drawCount: number,
  drawFour: PendingDrawFour | null,
  currentColor: Color | null,
  events: MatchEvent[],
): MatchResult {
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_draw_response",
      hands,
      drawPile: [...state.drawPile],
      discardPile,
      currentPlayerIndex: stepFrom(
        state.direction,
        state.players.length,
        actorIndex,
      ),
      currentColor,
      pendingDrawCount: drawCount,
      pendingDrawFour: drawFour,
    }),
    events,
  };
}

/**
 * 一张牌落地（hands 里已经移除了这张牌）：产生 played 事件、换当前颜色；
 * 手牌出完则对局结束（功能牌不结算效果），否则结算效果并轮到下一位。
 * 唯一例外是最后一张为 +4：不直接结束，仍进入等待选择，选完颜色后下一位
 * 进入等待摸牌回应——出牌前手里没有别的牌，质疑必然失败（见下），出牌者获胜。
 * 打出的是倒数第二张时先打开响应窗口（见 openResponseWindow），效果等窗口
 * 关闭后才结算；万能牌/+4 先等选颜色，选完才开窗口（见 chooseColor）。
 * 7/0 换牌房规开启时，数字 7 先等打出者选换牌对象（见 chooseSwapTarget），
 * 数字 0 落地时所有手牌沿出牌方向轮换；两种换牌那次出牌都不开有 UNO 要报的窗口
 * （打出者既不需要报也不会被抓），跳牌窗口照常。
 * 跳牌房规开启时，数字牌/功能牌落地后也打开响应窗口（不管有没有人能跳，
 * 避免泄露信息；万能牌和 +4 不开跳牌窗口）；开局翻出的首张不走这里。
 * actorIndex 是打出者的座位下标（跳牌时与轮到的座位不同，普通出牌可省略）。
 * stackDrawCount 是叠加房规下已经累计的张数（叠加动作出牌时传入；普通出牌是 0）：
 * 叠加的 +2 落地后不再让下一位摸牌，而是让下一位带着累计 stackDrawCount + 2
 * 进入等待摸牌回应；叠加的 +4 进入等待选择，选完颜色后按 stackDrawCount + 4 累计。
 * hadColorCardBeforePlay 是 +4 被质疑成败的判定依据（出牌前打出者手里有没有
 * 出牌前当前颜色的牌，见 hasColorCardBeforePlay），要在手牌减一之前算好传入；
 * 出不了 +4 的路径（跳牌）用默认值 false。
 */
export function landCard(
  state: MatchState,
  card: Card,
  hands: Card[][],
  stackDrawCount: number,
  actorIndex: number = state.currentPlayerIndex,
  hadColorCardBeforePlay: boolean = false,
): MatchResult {
  const playerId = state.players[actorIndex]?.playerId ?? "";
  const discardPile = [...state.discardPile, { ...card }];
  // 叠加动作（stackDrawCount > 0）打出的牌带叠加标记和落地后的累计张数，
  // 界面的「叠加 +2/+4，累计要摸 N 张」文案直接用事件里的字段，不再依赖
  // 此刻视图里有没有待摸数（跳牌开启时叠加的 +2 先开响应窗口，视图里没有）；
  // 普通打出不带这两个字段（累计 2 的链头 +2 按普通出牌展示）。
  // 叠加只能出 +2/+4（见 canStackCard），其它牌种不会走到叠加路径。
  // 跳牌（出牌者不是当时轮到的座位）带跳牌标记：openResponseWindow 把轮次
  // 转到窗口出牌者（跳牌时不是跳入者），所以执行到这里时 actorIndex 与
  // currentPlayerIndex 不同即为跳牌——普通出牌、出刚摸到的牌与叠加动作的
  // 出牌者都是当时轮到的座位，只有跳牌经 jumpInPlay 传入别人的座位；
  // 跳入的 +2 带上窗口累计（见 jumpInPlay），叠加与跳牌两个标记同时成立。
  // 回合超时、保留、接受摸牌不产生 played 事件，天然不带任何标记。
  const jumpedIn = actorIndex !== state.currentPlayerIndex;
  const playedEvent: MatchEvent = {
    type: "played",
    playerId,
    card: { ...card },
    ...(stackDrawCount > 0 ? { stacked: true as const } : {}),
    ...(stackDrawCount > 0
      ? {
          drawCount:
            card.kind === "draw_two"
              ? stackDrawCount + 2
              : card.kind === "wild_draw_four"
                ? stackDrawCount + 4
                : stackDrawCount,
        }
      : {}),
    ...(jumpedIn ? { jumpedIn: true as const } : {}),
  };
  const events: MatchEvent[] = [playedEvent];
  const actorHand = hands[actorIndex] ?? [];
  const handIsEmpty = actorHand.length === 0;
  // 打出了倒数第二张（手牌正好剩 1 张），或跳牌开启且落地的是数字牌/功能牌：
  // 先打开响应窗口，效果等窗口关闭后结算
  const opensWindow =
    !handIsEmpty &&
    (actorHand.length === 1 ||
      (state.houseRules.jumpIn && isNumberOrActionCard(card)));
  if (handIsEmpty && card.kind !== "wild_draw_four") {
    return {
      ok: true,
      match: nextState(state, {
        phase: "finished",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        result: {
          winnerId: playerId,
          rankings: rankingsOf(state, hands),
        },
      }),
      events: [
        ...events,
        {
          type: "finished",
          winnerId: playerId,
          rankings: rankingsOf(state, hands),
        },
      ],
    };
  }
  if (card.kind === "number") {
    if (state.houseRules.sevenZero && card.value === 7) {
      // 7/0 换牌：打出 7 后先等打出者选换牌对象（牌已上弃牌堆顶、手牌已减一、
      // 颜色已是这张 7 的颜色），选定后交换整手牌再按数字牌落地（见 chooseSwapTarget）。
      // 最后一张 7 在上面的结束分支直接获胜，不会走到这里。
      return {
        ok: true,
        match: nextState(state, {
          phase: "awaiting_choice",
          hands,
          drawPile: [...state.drawPile],
          discardPile,
          // 跳牌打进来的 7 也走这里：轮次先转到打出者（选对象的人）
          currentPlayerIndex: actorIndex,
          currentColor: card.color,
          pendingChoice: {
            kind: "swap_target",
            card: { ...card },
            actorIndex,
          },
        }),
        events,
      };
    }
    if (state.houseRules.sevenZero && card.value === 0) {
      // 7/0 换牌：打出 0 时所有手牌沿出牌方向轮换（每个人的手牌传给他的下一位），
      // 换完再开窗口/结算。最后一张 0 在上面的结束分支直接获胜，不会走到这里。
      const playerCount = state.players.length;
      const rotated: Card[][] = state.players.map(() => []);
      for (let seat = 0; seat < playerCount; seat += 1) {
        rotated[stepFrom(state.direction, playerCount, seat)] = [
          ...(hands[seat] ?? []),
        ];
      }
      const rotatedEvents: MatchEvent[] = [
        ...events,
        { type: "hands_rotated", direction: state.direction },
      ];
      // 换牌那次出牌不开有 UNO 要报的窗口（打出者既不需要报也不会被抓）；
      // 跳牌窗口照常打开，但窗口里没有报/抓 UNO 的动作
      if (state.houseRules.jumpIn) {
        return openResponseWindow(
          state,
          card,
          rotated,
          discardPile,
          rotatedEvents,
          {
            card: { ...card },
            actorIndex,
            unoCalled: false,
            drawFour: null,
            stackDrawCount: 0,
            suppressUno: true,
          },
        );
      }
      return {
        ok: true,
        match: nextState(state, {
          phase: "awaiting_play",
          hands: rotated,
          drawPile: [...state.drawPile],
          discardPile,
          currentPlayerIndex: stepFrom(
            state.direction,
            playerCount,
            actorIndex,
          ),
          currentColor: card.color,
        }),
        events: rotatedEvents,
      };
    }
    if (opensWindow) {
      return openResponseWindow(state, card, hands, discardPile, events, {
        card: { ...card },
        actorIndex,
        unoCalled: false,
        drawFour: null,
        stackDrawCount,
        suppressUno: false,
      });
    }
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_play",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentPlayerIndex: stepFrom(
          state.direction,
          state.players.length,
          actorIndex,
        ),
        currentColor: card.color,
      }),
      events,
    };
  }
  if (isWildCard(card)) {
    // 万能牌/+4：先等打出者选颜色（牌已在弃牌堆顶、手牌已减一），选完才结算效果。
    // 记住打出之前的当前颜色；+4 的质疑成败由调用方在手牌减一之前算好的判定
    // 依据（出牌前手里有没有这个颜色的牌，见 hasColorCardBeforePlay）决定，
    // 只存在对局状态里，不进任何视图。出牌者把 +4 作为最后一张打出时手里没有
    // 别的牌，质疑必然失败：质疑者摸 6 张并跳过回合，出牌者获胜（见 challengeDrawFour）。
    const previousColor = state.currentColor;
    const challengeable =
      card.kind === "wild_draw_four" &&
      previousColor !== null &&
      hadColorCardBeforePlay;
    return {
      ok: true,
      match: nextState(state, {
        phase: "awaiting_choice",
        hands,
        drawPile: [...state.drawPile],
        discardPile,
        currentColor: null,
        pendingChoice: {
          kind: "color",
          card: { ...card },
          actorIndex,
          advanceAfterChoice: true,
          previousColor,
          challengeable,
          stackDrawCount,
        },
      }),
      events,
    };
  }
  if (!isActionCard(card)) {
    // 能走到这里的只有功能牌、万能牌和 +4
    throw new Error("对局状态不完整");
  }
  if (opensWindow) {
    return openResponseWindow(state, card, hands, discardPile, events, {
      card: { ...card },
      actorIndex,
      unoCalled: false,
      drawFour: null,
      stackDrawCount,
      suppressUno: false,
    });
  }
  if (card.kind === "draw_two" && state.houseRules.stacking) {
    // 开启叠加时 +2 落地不再直接让下一位摸牌：落地换色后，下一位带着累计
    // stackDrawCount + 2 张进入等待摸牌回应（+2 不能被质疑）。普通打出的 +2
    // 的 stackDrawCount 是 0（累计 2），叠加的 +2 带着之前的累计。首张翻出的
    // +2 不走这里：没有出牌者，直接结算，见 createMatch。
    return enterDrawResponse(
      state,
      hands,
      discardPile,
      actorIndex,
      stackDrawCount + 2,
      null,
      card.color,
      events,
    );
  }
  const resolved = resolveActionCard(
    card,
    state.players,
    state.direction,
    actorIndex,
    hands,
    [...state.drawPile],
    discardPile,
    state.rng,
  );
  return {
    ok: true,
    match: nextState(state, {
      phase: "awaiting_play",
      hands: resolved.hands,
      drawPile: resolved.drawPile,
      discardPile: resolved.discardPile,
      rng: resolved.rng,
      currentPlayerIndex: resolved.currentPlayerIndex,
      direction: resolved.direction,
      currentColor: card.color,
    }),
    events: [...events, ...resolved.events],
  };
}

/**
 * 「从手里移除那张牌、让它落地」的公共收尾：+4 的质疑判定依据（出牌前手里
 * 有没有当前颜色的牌，见 hasColorCardBeforePlay）在手牌减一之前算好并传给
 * landCard。普通出牌、叠加、出摸到的牌和跳牌四条出牌路径共用它，「最后一张
 * +4 的质疑」的判定只在这里算一次，不会分叉；跳牌出不了 +4（见
 * matchesTopForJump），算出来的判定依据用不到，结果与默认 false 一致。
 */
export function removeAndLandCard(
  state: MatchState,
  hands: Card[][],
  hand: Card[],
  position: number,
  card: Card,
  stackDrawCount: number,
  actorIndex: number,
): MatchResult {
  // +4 的质疑判定依据（出牌前手里有没有当前颜色的牌）在手牌减一之前算好
  const hadColorCardBeforePlay = hasColorCardBeforePlay(
    hand,
    state.currentColor,
  );
  hand.splice(position, 1);
  return landCard(
    state,
    card,
    hands,
    stackDrawCount,
    actorIndex,
    hadColorCardBeforePlay,
  );
}
