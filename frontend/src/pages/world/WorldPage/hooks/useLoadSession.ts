// 副作用：页面挂载时询问 GET /api/v1/identity/me，写入 sessionStore。
import { useEffect } from "react";
import { ActorSchema } from "@/infrastructure/contract";
import { getJson } from "@/infrastructure/httpClient";
import { getSessionSnap, setSession } from "@/shared/stores/sessionStore";

export function useLoadSession(): void {
  useEffect(() => {
    let alive = true;
    const initialSession = getSessionSnap();
    void getJson("/api/v1/identity/me", ActorSchema).then((outcome) => {
      // 查询期间已登录或登出时，保留最新的会话状态。
      if (!alive || getSessionSnap() !== initialSession) return;
      if (outcome.kind === "succeeded") setSession({ kind: "signedIn", actor: outcome.result });
      else if (outcome.failure.kind === "command" && outcome.failure.error.kind === "Unauthenticated")
        setSession({ kind: "anonymous" });
      else setSession({ kind: "unknown" });
    });
    return () => {
      alive = false;
    };
  }, []);
}
