import type { Color, MatchEvent } from "@uno/client-core";
import { cardFaceLabel } from "./cardFaceLabel";

// 昵称来源的形状：房间快照的 seats 就满足（RoomSeat 多出的字段不影响）。
// takeover 可选带上：牌桌据此显示「托管中」徽章。
export interface NicknameEntry {
  playerId: string;
  nickname: string;
  takeover?: boolean;
}

// 昵称来源里的昵称，查不到叫「未知玩家」（与牌桌一致）。
export function nicknameOf(
  playerId: string,
  nicknames: ReadonlyArray<NicknameEntry>,
): string {
  return (
    nicknames.find((entry) => entry.playerId === playerId)?.nickname ??
    "未知玩家"
  );
}

// 事件里的玩家怎么称呼：自己叫「你」，其他人叫昵称。
function playerName(
  playerId: string,
  nicknames: ReadonlyArray<NicknameEntry>,
  meId: string,
): string {
  return playerId === meId ? "你" : nicknameOf(playerId, nicknames);
}

// 出牌方向的中文（与牌桌一致；术语表把「顺时针/逆时针」列为避免用词）。
// 参数用同值的字面量联合，不必再出口 PlayDirection。
function directionText(direction: "forward" | "backward"): string {
  return direction === "forward" ? "正向" : "反向";
}

// 颜色中文名（与牌桌、卡面标签里的映射同值，各自独立，暂不互相依赖）。
const COLOR_NAMES: Record<Color, string> = {
  red: "红色",
  yellow: "黄色",
  green: "绿色",
  blue: "蓝色",
};

/** describeEvent 的补充信息：事件本身不带、要从当前视图取的字段 */
export interface DescribeEventOptions {
  /**
   * 此刻视图里的累计待摸张数（叠加链上，pendingDraw.count，issue #14）。
   * played 的 +2 落在叠加链上（累计超过一张 +2 的 2）时用它点出累计数；
   * 不在等待摸牌回应阶段时这个字段不存在
   */
  pendingDrawCount?: number;
}

/**
 * 把一条对局事件翻译成一句简体中文提示。
 * 牌的说法与卡面无障碍标签一致（cardFaceLabel）；术语按 GLOSSARY.md。
 * 带兜底分支：不认识的类型返回「对局继续」，不抛错、不做穷尽性检查——
 * 协议对 match 是宽松解码，之后新增事件类型时旧客户端也能照常显示。
 */
export function describeEvent(
  event: MatchEvent,
  nicknames: ReadonlyArray<NicknameEntry>,
  meId: string,
  options?: DescribeEventOptions,
): string {
  switch (event.type) {
    case "match_started":
      return `对局开始，首张是 ${cardFaceLabel(event.openingCard)}`;
    case "played":
      // 叠加（issue #14）：+2 接在叠加链上时点出累计张数（引擎保证链上的
      // 累计 ≥ 4，链头那张普通打出的 +2 累计是 2，按普通出牌展示）；
      // 叠加的 +4 落地先进选色、还没有累计数，走普通文案。
      if (
        event.card.kind === "draw_two" &&
        options?.pendingDrawCount !== undefined &&
        options.pendingDrawCount > 2
      ) {
        return `${playerName(event.playerId, nicknames, meId)} 叠加 +2，累计要摸 ${options.pendingDrawCount} 张`;
      }
      return `${playerName(event.playerId, nicknames, meId)} 打出了 ${cardFaceLabel(event.card)}`;
    case "drew":
      return `${playerName(event.playerId, nicknames, meId)} 摸了 ${event.count} 张牌`;
    case "no_draw":
      return `${playerName(event.playerId, nicknames, meId)} 没摸到牌，回合结束`;
    case "skipped":
      return `${playerName(event.playerId, nicknames, meId)} 被跳过`;
    case "direction_reversed":
      return `出牌方向反转，现在${directionText(event.direction)}`;
    case "color_chosen":
      return `${playerName(event.playerId, nicknames, meId)} 选择了 ${COLOR_NAMES[event.color]}`;
    case "hands_swapped":
      return `${playerName(event.playerId, nicknames, meId)} 和 ${playerName(event.targetPlayerId, nicknames, meId)} 交换了手牌`;
    case "hands_rotated":
      return `所有玩家按${directionText(event.direction)}轮换了手牌`;
    case "challenged":
      return `${playerName(event.challengerId, nicknames, meId)} 质疑了 ${playerName(event.accusedId, nicknames, meId)}，质疑${event.success ? "成功" : "失败"}`;
    case "wild_draw_four_returned":
      return `${playerName(event.playerId, nicknames, meId)} 收回了 +4，当前颜色恢复为 ${COLOR_NAMES[event.color]}`;
    case "uno_called":
      return `${playerName(event.playerId, nicknames, meId)} 报了 UNO`;
    case "uno_caught":
      return `${playerName(event.byPlayerId, nicknames, meId)} 抓到 ${playerName(event.playerId, nicknames, meId)} 没报 UNO`;
    case "uno_catch_failed":
      return `${playerName(event.byPlayerId, nicknames, meId)} 想抓 ${playerName(event.targetPlayerId, nicknames, meId)}的 UNO，但对方已经报过了`;
    case "finished":
      return `${playerName(event.winnerId, nicknames, meId)} 获胜`;
    default:
      return "对局继续";
  }
}
