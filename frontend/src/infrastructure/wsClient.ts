import { ServerFrameSchema, type ClientFrame, type ServerFrame } from "./contract";
import type { ConnectionState } from "@/shared/stores/liveWorldStore";
import { retryDelayMs } from "@/pages/world/WorldPage/functions/pilot";

export type WsHandle = { send(frame: ClientFrame): void; close(): void };

/** view="home"：主页 /home 的连接（README §18.14，工单 059）——计入浏览器在场，但永远是 Monitor。 */
export function openWorldSocket(onFrame: (frame: ServerFrame) => void, onState: (state: ConnectionState) => void,
  view?: "home"): WsHandle {
  const url = new URL(view ? `/ws?view=${view}` : "/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  let active: WebSocket | null = null;
  let timer: number | undefined;
  let attempt = 0;
  let stopped = false;
  let warned = false;

  function retry() {
    const delay = retryDelayMs(attempt++);
    timer = window.setTimeout(connect, delay);
    onState({ kind: "lost", retryInMs: delay });
  }

  function invalidFrame() {
    if (!warned) {
      warned = true;
      console.warn("已忽略不符合契约的世界消息");
    }
  }

  function connect() {
    if (stopped || active?.readyState === WebSocket.CONNECTING || active?.readyState === WebSocket.OPEN) return;
    window.clearTimeout(timer);
    active = null;
    onState({ kind: "connecting", attempt });
    if (stopped) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      retry();
      return;
    }
    active = socket;
    socket.onmessage = (event: MessageEvent<unknown>) => {
      if (active !== socket) return;
      let data: unknown;
      try {
        if (typeof event.data !== "string") return invalidFrame();
        data = JSON.parse(event.data);
      } catch {
        return invalidFrame();
      }
      const frame = ServerFrameSchema.safeParse(data);
      if (!frame.success) return invalidFrame();
      if (frame.data.kind === "Welcome") attempt = 0;
      onFrame(frame.data);
    };
    // Browser errors also fire close. Schedule exactly one retry there.
    socket.onclose = () => {
      if (active !== socket) return;
      active = null;
      retry();
    };
  }

  function visible() {
    if (document.visibilityState === "visible") connect();
  }

  document.addEventListener("visibilitychange", visible);
  connect();
  return {
    send(frame) {
      if (active?.readyState === WebSocket.OPEN) active.send(JSON.stringify(frame));
    },
    close() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      if (active) {
        active.onmessage = null;
        active.onclose = null;
        active.close();
        active = null;
      }
      onState({ kind: "idle" });
    },
  };
}
