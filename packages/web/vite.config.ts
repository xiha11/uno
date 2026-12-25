import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 服务端监听的端口；与服务端共用 PORT 环境变量，保证 pnpm dev 时两边一致。
const serverPort = process.env.PORT ?? "3000";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${serverPort}`,
      },
      "/ws": {
        target: `http://127.0.0.1:${serverPort}`,
        ws: true,
      },
    },
  },
});
