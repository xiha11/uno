import { useEffect, useRef, useState } from "react";
import { shouldReconnect } from "@uno/client-core";
import { appRouteDecision } from "./appRoute";
import { roomStorage, credentialStorage, unoClient } from "./unoClient";
import { navigateToHash } from "./hashNavigate";
import { HOME_HASH, parseHash, ROOM_HASH, type Route } from "./router";
import { useRoomStore } from "./roomStore";
import HomePage from "./HomePage";
import JoinPage from "./JoinPage";
import RoomPage from "./RoomPage";
import styles from "./App.module.css";
import { gameName } from "./config";

// 应用壳：极简 hash 路由（任务书已定，不引入路由库）。
// 建房或加入成功（房间快照到达）后进入房间页；被移出、房间过期或断线重连后房间状态
// 被清除时回首页；离开页面时清掉错误提示。

function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseHash(window.location.hash),
  );
  useEffect(() => {
    const handleHashChange = () => {
      setRoute(parseHash(window.location.hash));
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);
  return route;
}

export default function App() {
  const route = useHashRoute();
  const room = useRoomStore((state) => state.room);
  const kicked = useRoomStore((state) => state.kicked);
  const roomExpired = useRoomStore((state) => state.roomExpired);
  const roomLost = useRoomStore((state) => state.roomLost);
  const clearError = useRoomStore((state) => state.clearError);
  const setKicked = useRoomStore((state) => state.setKicked);
  const setRoomExpired = useRoomStore((state) => state.setRoomExpired);
  const setRoomLost = useRoomStore((state) => state.setRoomLost);

  useEffect(() => {
    unoClient.start();
  }, []);

  // 刷新后重连：这个标签页里还持久化着房间和凭据时，直接回到房间页。
  // reconnect 由核心层在连接建立时自动发；取回快照后房间页就有数据了，
  // 找不回座位（凭据失效）会经「房间丢失」通道回首页提示
  useEffect(() => {
    if (
      shouldReconnect({
        room: roomStorage.read(),
        credential: credentialStorage.read(),
        // 刷新后「主动离开」的标记必然是初始值（离开时连持久化都清掉了）
        detached: false,
      })
    ) {
      navigateToHash(ROOM_HASH);
    }
  }, []);

  // 路由与首页提示标记的联动（判定见 appRoute.ts，导航在这里执行）：
  // 有房间快照就回房间页；被房主移出、房间过期或断线重连后房间状态被清掉时
  // 回首页显示提示；玩家从首页离开（加入、建房、单机都一样）时统一清掉标记放行，
  // 不再被残留的标记拉回首页（提示文案由标记置真拉回首页的那次保留给首页显示）
  const previousPageRef = useRef(route.page);
  useEffect(() => {
    const decision = appRouteDecision({
      page: route.page,
      previousPage: previousPageRef.current,
      hasRoom: room !== undefined,
      flags: { kicked: kicked !== undefined, roomExpired, roomLost },
    });
    previousPageRef.current = route.page;
    if (decision.navigateTo === "room") {
      navigateToHash(ROOM_HASH);
    } else if (decision.navigateTo === "home") {
      navigateToHash(HOME_HASH);
    }
    if (decision.clearFlags) {
      setKicked(undefined);
      setRoomExpired(false);
      setRoomLost(false);
    }
  }, [
    route.page,
    room,
    kicked,
    roomExpired,
    roomLost,
    setKicked,
    setRoomExpired,
    setRoomLost,
  ]);

  useEffect(() => {
    clearError();
    // 离开页面时清掉错误提示；首页提示标记的清除时机见上面的联动 effect
  }, [route, clearError]);

  // 房间页用紧凑框架（标题缩小、留白收窄），大厅与牌桌在桌面一屏放得下；
  // 首页与加入页保持原排版（issue #19 布局整理）
  const inRoom = route.page === "room";

  return (
    <main className={inRoom ? `${styles.app} ${styles.appInRoom}` : styles.app}>
      <h1
        className={
          inRoom ? `${styles.title} ${styles.titleInRoom}` : styles.title
        }
      >
        {gameName}
      </h1>
      {route.page === "home" && <HomePage />}
      {/* key 让加入页在链接里的房间码变化时重挂载，自动把新码填进输入框 */}
      {route.page === "join" && (
        <JoinPage key={route.roomCode} roomCode={route.roomCode} />
      )}
      {route.page === "room" && <RoomPage />}
      {/* 竖屏提示（issue #25）：应用只按横屏设计，视口高大于宽时只显示「请横屏」，
          其余内容被 App.module.css 的竖屏断点隐藏（不可见、不可聚焦、不在无障碍树里）；
          横过来后恢复，不引入 JS 监听 */}
      <div className={styles.portraitHint}>请横屏</div>
    </main>
  );
}
