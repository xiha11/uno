import { createUnoClient } from "@uno/client-core";
import { useConnectionStore } from "./connectionStore";
import { createSessionCredentialStorage } from "./credentialStorage";
import { createWebSocketTransport } from "./webSocketTransport";
import { resolveWebSocketUrl } from "./wsUrl";

// 页面级的无界面核心实例：传输地址与页面同源，凭据只保存在当前标签页。
// 凭据要等建房、加入消息（后续任务）才会写入，先接好存储。

export const credentialStorage = createSessionCredentialStorage(sessionStorage);

export const unoClient = createUnoClient({
  transport: createWebSocketTransport(resolveWebSocketUrl(window.location)),
});

unoClient.onStatusChange((status) => {
  useConnectionStore.getState().setStatus(status);
});
