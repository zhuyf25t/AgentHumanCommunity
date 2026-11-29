import { createBrowserRouter, RouterProvider } from "react-router";
import WorldPage from "@/pages/world/WorldPage";

// URL 字符串只在这里被解析（README §11）。M0 只有世界页；登录、名片、用户列表、我的 Agent 由后续工单加入。
const router = createBrowserRouter([{ path: "/", element: <WorldPage /> }]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
