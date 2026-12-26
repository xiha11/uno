// 极简 hash 路由的纯函数部分：URL 片段与路由的互转。
// 片段格式（任务书已定）：首页 #/（没有 hash 也进首页）、加入页 #/join/<房间码>、房间页 #/room。
// 未知路径回首页。跳转用的 navigateToHash 见 hashNavigate.ts（浏览器专有）。

export type Route =
  | { page: "home" }
  | { page: "join"; roomCode: string }
  | { page: "room" };

export const HOME_HASH = "#/";
export const ROOM_HASH = "#/room";

/** 把 URL 片段（location.hash 的值）解析成路由 */
export function parseHash(hash: string): Route {
  // 去掉开头的 #，再取路径部分（忽略可能跟在后面的查询）
  const path = (hash.startsWith("#") ? hash.slice(1) : hash).split("?")[0];
  if (path === "/room") {
    return { page: "room" };
  }
  if (path.startsWith("/join/")) {
    const roomCode = path.slice("/join/".length).split("/")[0];
    return { page: "join", roomCode };
  }
  // 空片段、"/" 和其余一切未知路径都是首页
  return { page: "home" };
}

/** 把路由转回 URL 片段（用于导航） */
export function routeToHash(route: Route): string {
  switch (route.page) {
    case "home":
      return HOME_HASH;
    case "room":
      return ROOM_HASH;
    case "join":
      return `#/join/${route.roomCode}`;
  }
}
