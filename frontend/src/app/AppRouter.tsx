import { createBrowserRouter, RouterProvider } from "react-router";
import LoginPage from "@/pages/auth/LoginPage";
import RegisterPage from "@/pages/auth/RegisterPage";
import AgentPage from "@/pages/me/AgentPage";
import CardPage from "@/pages/me/CardPage";
import DirectoryPage from "@/pages/people/DirectoryPage";
import WorldPage from "@/pages/world/WorldPage";
import HomePage from "@/pages/home/HomePage";
import InfoPage from "@/pages/info/InfoPage";

// 模拟模式与组件陈列只在开发构建中注册；生产构建会把这段连同动态导入一起删掉（README §18.5 / F1）。
const devRoutes = import.meta.env.DEV
  ? [
      { path: "/dev/world", lazy: async () => ({ Component: (await import("@/dev/DevWorld")).default }) },
      { path: "/dev/ui", lazy: async () => ({ Component: (await import("@/ui/Gallery")).default }) },
    ]
  : [];

const router = createBrowserRouter([
  { path: "/", element: <WorldPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/register", element: <RegisterPage /> },
  { path: "/me/card", element: <CardPage /> },
  { path: "/me/agent", element: <AgentPage /> },
  { path: "/people", element: <DirectoryPage /> },
  { path: "/home", element: <HomePage /> },
  { path: "/welcome", element: <InfoPage kind="welcome" /> },
  { path: "/privacy", element: <InfoPage kind="privacy" /> },
  { path: "/terms", element: <InfoPage kind="terms" /> },
  ...devRoutes,
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
