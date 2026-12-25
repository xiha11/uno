import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { gameName } from "./config";

document.title = gameName;

const container = document.getElementById("root");
if (!container) {
  throw new Error("找不到挂载点 #root");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
