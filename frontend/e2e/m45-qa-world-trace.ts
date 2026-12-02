import type { BrowserContext } from "@playwright/test";
import type { Facing, TabRole, Tile } from "../src/infrastructure/contract";

export type KeyTrace = { type: string; key: string; at: number; trusted: boolean; repeat: boolean; focused: boolean; visibility: string };
export type SocketTrace = { type: "open" | "error" | "close"; at: number; code?: number; reason?: string; wasClean?: boolean };
type PageStatus = {
  source: "page"; event: "status-handled"; connKey: string; statusSeq: number;
  accountId: string; tile: Tile; facing: Facing; wallMs: number; monoMs: number; handlerMs: number;
};

declare global {
  interface Window {
    qaWorldPage: {
      keys: KeyTrace[];
      sockets: SocketTrace[];
      statuses: PageStatus[];
      role: TabRole | null;
      tile: Tile | null;
      firstTrustedKeyDown: number | null;
      lastTrustedKeyUp: number | null;
    };
  }
}

export async function installWalkPageProbe(context: BrowserContext) {
  await context.addInitScript(() => {
    const probe: Window["qaWorldPage"] = {
      keys: [], sockets: [], statuses: [], role: null, tile: null, firstTrustedKeyDown: null, lastTrustedKeyUp: null,
    };
    window.qaWorldPage = probe;
    function recordKey(event: KeyboardEvent) {
      const at = performance.timeOrigin + event.timeStamp;
      probe.keys.push({ type: event.type, key: event.key, at,
        trusted: event.isTrusted, repeat: event.repeat, focused: document.hasFocus(), visibility: document.visibilityState });
      if (event.isTrusted && ["w", "a", "s", "d"].includes(event.key.toLowerCase())) {
        if (event.type === "keydown") probe.firstTrustedKeyDown ??= at;
        if (event.type === "keyup") probe.lastTrustedKeyUp = at;
      }
    }
    addEventListener("keydown", recordKey, true);
    addEventListener("keyup", recordKey, true);

    const native = WebSocket;
    const onmessage = Object.getOwnPropertyDescriptor(native.prototype, "onmessage");
    if (!onmessage?.set) throw new Error("WebSocket onmessage setter is unavailable");
    const setOnMessage = onmessage.set;
    let connections = 0;
    window.WebSocket = new Proxy(native, {
      construct(target, args: ConstructorParameters<typeof WebSocket>, newTarget) {
        const socket = Reflect.construct(target, args, newTarget) as WebSocket;
        if (new URL(socket.url).pathname !== "/ws") return socket;

        const connKey = "page:" + ++connections;
        let statusSeq = 0;
        let listener: WebSocket["onmessage"] = null;
        socket.addEventListener("open", () => probe.sockets.push({ type: "open", at: Date.now() }));
        socket.addEventListener("error", () => probe.sockets.push({ type: "error", at: Date.now() }));
        socket.addEventListener("close", event => probe.sockets.push({ type: "close", at: Date.now(),
          code: event.code, reason: event.reason, wasClean: event.wasClean }));
        Object.defineProperty(socket, "onmessage", {
          configurable: true,
          get: () => listener,
          set(next: WebSocket["onmessage"]) {
            listener = next;
            if (typeof next !== "function") {
              setOnMessage.call(socket, next);
              return;
            }
            setOnMessage.call(socket, function (this: WebSocket, event: MessageEvent) {
              const start = performance.now();
              next.call(this, event);
              const handled = performance.now();
              // Sample after the real synchronous product listener returns, before decoding evidence.
              if (typeof event.data !== "string" || !/"kind"\s*:\s*"(?:Status|Welcome|RoleChanged)"/u.test(event.data)) return;
              const frame = JSON.parse(event.data) as {
                kind: string;
                role?: TabRole;
                self?: { avatar: { accountId: string; tile: Tile; facing: Facing } };
              };
              if (frame.kind === "Status" && frame.self) {
                const { accountId, tile, facing } = frame.self.avatar;
                probe.tile = tile;
                probe.statuses.push({ source: "page", event: "status-handled", connKey, statusSeq: ++statusSeq,
                  accountId, tile, facing, wallMs: performance.timeOrigin + handled,
                  monoMs: handled, handlerMs: handled - start });
              } else if ((frame.kind === "Welcome" || frame.kind === "RoleChanged") && frame.role) {
                probe.role = frame.role;
              }
            });
          },
        });
        return socket;
      },
    });
  });
}
