// 加入链接 = 当前页面的 origin + path + #/join/<房间码>（任务书已定）。
// 纯函数；浏览器侧传 window.location 的 origin 和 pathname。

export interface PageAddress {
  origin: string;
  pathname: string;
}

export function buildJoinLink(address: PageAddress, roomCode: string): string {
  return `${address.origin}${address.pathname}#/join/${roomCode}`;
}
