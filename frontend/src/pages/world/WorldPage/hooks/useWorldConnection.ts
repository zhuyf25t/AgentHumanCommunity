import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { ClientFrame, Event } from "@/infrastructure/contract";
import { openWorldSocket, type WsHandle } from "@/infrastructure/wsClient";
import { setLiveWorld } from "@/shared/stores/liveWorldStore";
import { setWorldInfo } from "@/shared/stores/worldStore";
import { applyServerFrame } from "../functions/liveReducer";

export function useWorldConnection(accountId: string | null, onRelay?: (event: Event) => void,
  view?: "home"): (frame: ClientFrame) => void {
  const socket = useRef<WsHandle | null>(null);
  const relay = useRef({ accountId, onRelay });
  useLayoutEffect(() => { relay.current = { accountId, onRelay }; }, [accountId, onRelay]);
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
          if (frame.kind === "Relay" && relay.current.accountId === accountId) relay.current.onRelay?.(frame.event);
        },
        (connection) => {
          if (active) setLiveWorld((world) => ({ ...world, connection }));
        },
        view,
      );
    });
    return () => {
      active = false;
      socket.current?.close();
      socket.current = null;
      setLiveWorld(null);
    };
  }, [accountId, view]);

  return useCallback((frame: ClientFrame) => socket.current?.send(frame), []);
}
