import type { Route } from "./router";

// 路由与首页提示标记的联动（纯函数部分，App 的 effect 按它的决定导航与清除）：
// 被移出、房间过期、房间丢失三类标记任一为真时，界面要回到首页显示提示；
// 玩家从首页离开（点「加入」「建房」「单机」都一样）时统一清掉标记放行——
// 否则被挤下线回到首页后再点「加入」，路由会被残留的标记拉回首页，要点两次。
// 提示文案本身保留给首页：标记置真把路由拉回首页时不清标记，提示照常显示。

/** 首页的三类提示标记：任一为真都表示「回首页显示提示」 */
export interface HomeNoticeFlags {
  /** 被要求离开房间（房主移出 / 座位被接管） */
  kicked: boolean;
  /** 房间因长时间空闲被关闭 */
  roomExpired: boolean;
  /** 凭据重连被拒（座位已不在房间） */
  roomLost: boolean;
}

export interface AppRouteInput {
  /** 当前路由页 */
  page: Route["page"];
  /** 上一次运行时的路由页（首次运行等于当前页，不算离开） */
  previousPage: Route["page"];
  /** 房间快照在手（建房/加入成功），人在房间页之外时要拉回房间页 */
  hasRoom: boolean;
  flags: HomeNoticeFlags;
}

export interface AppRouteDecision {
  /** 要导航到的页；undefined 表示不动路由 */
  navigateTo: "home" | "room" | undefined;
  /** 是否清掉首页提示标记 */
  clearFlags: boolean;
}

/** 按当前页、上一页、房间快照与提示标记，算出导航与清标记的决定 */
export function appRouteDecision(input: AppRouteInput): AppRouteDecision {
  const leavingHome = input.previousPage === "home" && input.page !== "home";
  const flagsSet =
    input.flags.kicked || input.flags.roomExpired || input.flags.roomLost;
  // 建房/加入成功（快照到手）：回房间页；标记是否清看是不是正从首页离开
  if (input.hasRoom && input.page !== "room") {
    return { navigateTo: "room", clearFlags: leavingHome };
  }
  if (flagsSet) {
    // 玩家正从首页离开：清掉标记放行，不把路由拉回去
    if (leavingHome) {
      return { navigateTo: undefined, clearFlags: true };
    }
    // 人在其他页时标记置真：回首页显示提示（标记不清，提示留给首页）
    if (input.page !== "home") {
      return { navigateTo: "home", clearFlags: false };
    }
    // 人在首页：不动，提示继续显示；离开首页的那次运行再清（见上）
  }
  return { navigateTo: undefined, clearFlags: leavingHome };
}
