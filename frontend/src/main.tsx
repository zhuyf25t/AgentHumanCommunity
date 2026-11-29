import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppRouter } from "@/app/AppRouter";
import "@/styles.css";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html 缺少 #root");

createRoot(root).render(
  <StrictMode>
    <AppRouter />
  </StrictMode>,
);
