import { useRoomStore } from "./roomStore";

// 提交处理函数的共用样板：先清掉上次被拒的错误，再挂上「提交在途」，
// 最后发出请求。在途保护（提交后按钮禁用，收到房间快照或错误、或连接断开时
// 由 unoClient.ts 桥接处解除）的判定在 pendingSubmit.ts。
// 房间页的四个动作与首页的两个入口共用，避免三行样板各写一遍。

export function useSubmit(): (submit: () => void) => void {
  const clearError = useRoomStore((state) => state.clearError);
  const setPendingSubmit = useRoomStore((state) => state.setPendingSubmit);
  return (submit) => {
    clearError();
    setPendingSubmit(true);
    submit();
  };
}
