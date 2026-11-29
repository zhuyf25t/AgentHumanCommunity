import { useCallback, useEffect, useRef } from "react";
import type { ClientFrame } from "@/infrastructure/contract";
import { openWorldSocket, type WsHandle } from "@/infrastructure/wsClient";
import { setLiveWorld } from "@/shared/stores/liveWorldStore";
import { setWorldInfo } from "@/shared/stores/worldStore";
import { applyServerFrame } from "../functions/liveReducer";

export function useWorldConnection(accountId: string | null) {
  const socket = useRef<WsHandle | null>(null);
  useEffect(() => {
    if (accountId === null) return;
    let active = true;
    // StrictMode 会先挂载再立即卸载一次。只为仍挂载的页面向服务器登记标签页。
    queueMicrotask(() => {
      if (!active) return;
      socket.current = openWorldSocket(
        (frame) => {
          if (!active) return;
          if (frame.kind === "Welcome") setWorldInfo(frame.info);
          setLiveWorld((world) => applyServerFrame(world, frame));
        },
        (connection) => {
          if (active) setLiveWorld((world) => ({ ...world, connection }));
        },
      );
    });
    return () => {
      active = false;
      socket.current?.close();
      socket.current = null;
      setLiveWorld(null);
    };
  }, [accountId]);

  return useCallback((frame: ClientFrame) => socket.current?.send(frame), []);
}
