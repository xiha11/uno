// 平台传输接口：一条到服务器的连接。
// 连接管理（client.ts）只认这个接口；web 提供浏览器的实现，小游戏将来用 wx.connectSocket 实现。
// close 之后可以再次 connect 重建连接（自动重连就是这么做的）。

/** 传输事件的接收方；connect 时注册 */
export interface TransportHandler {
  /** 连接已建立 */
  onOpen(): void;
  /** 收到一段文本 */
  onText(text: string): void;
  /** 连接已关闭（无论哪一方发起） */
  onClose(): void;
  /** 连接出错；状态以紧随其后的关闭事件为准 */
  onError(error: unknown): void;
}

export interface Transport {
  /** 开始建立连接；结果通过 handler 事件通知 */
  connect(handler: TransportHandler): void;
  /** 发送一段文本 */
  send(text: string): void;
  /** 关闭连接 */
  close(): void;
}
