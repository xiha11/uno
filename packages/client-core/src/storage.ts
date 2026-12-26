// 平台存储接口：读写重连凭据字符串。
// web 用当前标签页的会话存储实现，小游戏将来用 wx.setStorageSync 实现。

export interface CredentialStorage {
  /** 读出凭据；不存在时返回 undefined */
  read(): string | undefined;
  /** 写入凭据，覆盖旧值 */
  write(value: string): void;
  /** 忘掉凭据 */
  clear(): void;
}
