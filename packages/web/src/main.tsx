import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { gameName } from "./config";

document.title = gameName;

const container = document.getElementById("root");
if (!container) {
  throw new Error("找不到挂载点 #root");
}

// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// DEV 下访问 #/prototype/… 时渲染原型页；动态 import 让产品构建不打包它。其余照旧渲染 <App />
if (import.meta.env.DEV && window.location.hash.startsWith("#/prototype/")) {
  import("./prototype/PrototypeTable").then(({ default: PrototypeTable }) => {
    document.title = `${gameName} · 横屏牌桌原型`;
    createRoot(container).render(
      <StrictMode>
        <PrototypeTable />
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
