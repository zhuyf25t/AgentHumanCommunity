// 全局核心数据：当前会话（README §7.9）。
import { create } from "zustand";
import type { Actor } from "@/infrastructure/contract";

export type SessionState =
  | { kind: "unknown" } // 尚未询问服务器，或网络失败
  | { kind: "anonymous" } // 服务器明确返回 Unauthenticated
  | { kind: "signedIn"; actor: Actor };

const sessionStore = create<{ session: SessionState }>(() => ({ session: { kind: "unknown" } }));

export const useSession = (): SessionState => sessionStore((state) => state.session);
export const getSessionSnap = (): SessionState => sessionStore.getState().session;
export const setSession = (session: SessionState): void => sessionStore.setState({ session });
