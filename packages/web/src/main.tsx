import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { gameName } from "./config";

document.title = gameName;

const container = document.getElementById("root");
if (!container) {
  throw new Error("找不到挂载点 #root");
}

// 试听路由（issue #38，规格 #33）：#/sounds 只在开发模式挂载，列出并试听
// 全部音效。动态 import 让产品构建不含试听页；线上访问 #/sounds 走 <App />
// 的路由（parseHash 不认识它，回落到首页）。其余照旧渲染 <App />。
if (import.meta.env.DEV && window.location.hash === "#/sounds") {
  import("./SoundsPage").then(({ default: SoundsPage }) => {
    document.title = `${gameName} · 音效试听`;
    createRoot(container).render(
      <StrictMode>
        <SoundsPage />
      </StrictMode>,
    );
  });
} else {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
