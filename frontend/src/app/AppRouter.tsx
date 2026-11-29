import { createBrowserRouter, RouterProvider } from "react-router";
import LoginPage from "@/pages/auth/LoginPage";
import RegisterPage from "@/pages/auth/RegisterPage";
import WorldPage from "@/pages/world/WorldPage";

const router = createBrowserRouter([
  { path: "/", element: <WorldPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/register", element: <RegisterPage /> },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
