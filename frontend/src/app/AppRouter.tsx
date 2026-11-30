import { createBrowserRouter, RouterProvider } from "react-router";
import LoginPage from "@/pages/auth/LoginPage";
import RegisterPage from "@/pages/auth/RegisterPage";
import AgentPage from "@/pages/me/AgentPage";
import CardPage from "@/pages/me/CardPage";
import DirectoryPage from "@/pages/people/DirectoryPage";
import WorldPage from "@/pages/world/WorldPage";

const router = createBrowserRouter([
  { path: "/", element: <WorldPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/register", element: <RegisterPage /> },
  { path: "/me/card", element: <CardPage /> },
  { path: "/me/agent", element: <AgentPage /> },
  { path: "/people", element: <DirectoryPage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
