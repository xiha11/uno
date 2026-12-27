import type { MatchView } from "@uno/client-core";
import {
  acceptDrawControl,
  callUnoControl,
  catchUnoControl,
  challengeControl,
  challengeHint,
  handCardStates,
  matchControls,
  responseWindowHint,
  shouldChooseColor,
  stackBlockedHint,
  swapTargetControl,
} from "./matchControls";
import { unoBadgeSeats } from "./unoBadge";

// 操作区与手牌的控制量（MatchTable 拆分第一段）：把「调用一批纯函数算手牌
// 状态和各类按钮」打包成一个 hook，返回一个对象；无状态，每次渲染重算。
// connected（链路就绪）与 stacking（叠加房规开关）来自 store 订阅，由调用处
// 传入；各返回值的判定见 matchControls / unoBadge 的纯函数（有单测）。
export function useMatchControls(
  match: MatchView,
  meId: string,
  {
    stacking,
    connected,
  }: {
    stacking: boolean;
    connected: boolean;
  },
) {
  const cardStates = handCardStates(match, meId, { stacking, connected });
  const controls = matchControls(match, meId);
  // 轮到我选颜色：弹出选色弹层，期间手牌不可点（issue #10）
  const choosingColor = shouldChooseColor(match, meId);
  // 轮到我选换牌对象（issue #15 7/0 换牌）：同一套弹层样式，与选色互斥
  const swapTargets = swapTargetControl(match, meId);
  const choosingSwap = swapTargets.kind === "swap_target";
  // 轮到我接受摸牌：操作区显示「摸 N 张」（N 取待摸张数）
  const drawControl = acceptDrawControl(match, meId);
  // 叠加接不上时的原因提示（issue #14）：只在叠加房规开启且轮到我时可能有
  const stackHint = stackBlockedHint(match, meId, stacking);
  // 轮到我且这次摸牌可质疑：操作区在「摸 N 张」旁显示「质疑」（issue #11），
  // 按钮旁带一句说明（规格用户故事 52，前端修复五）
  const challenge = challengeControl(match, meId);
  const challengeNote = challengeHint(match, meId);
  // 有 UNO 要报的响应窗口（issue #13）：我是出牌者且还没报 →「UNO!」按钮；
  // 不是出牌者且他还没报 →「抓 UNO」按钮。两者按角色互斥，与跳牌高亮不互斥
  const callUno = callUnoControl(match, meId);
  const catchUno = catchUnoControl(match, meId);
  // 响应窗口（issue #16 跳牌）：窗口期间的等待提示；只有可跳的窗口才有，
  // 未连接时不显示（催促让位给连接状态提示）
  const windowHint = responseWindowHint(match, meId, connected);
  // 只剩一张牌的玩家：座位牌上显示 UNO 标记（含我；对局结束后消失，issue #13）
  const unoBadges = unoBadgeSeats(match);
  return {
    cardStates,
    controls,
    choosingColor,
    swapTargets,
    choosingSwap,
    drawControl,
    stackHint,
    challenge,
    challengeNote,
    callUno,
    catchUno,
    windowHint,
    unoBadges,
  };
}
