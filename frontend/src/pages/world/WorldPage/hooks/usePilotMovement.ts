import { useEffect, useLayoutEffect, useRef } from "react";
import type { ClientFrame, GameRules, Pos, SelfStatus, Tile } from "@/infrastructure/contract";
import { terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { getLiveWorldSnap, setLiveWorld } from "@/shared/stores/liveWorldStore";
import { advance, type Heading } from "../functions/pilot";

const directions: Partial<Record<string, keyof Heading>> = { w: "up", s: "down", a: "left", d: "right" };

function stopped(): Heading {
  return { up: false, down: false, left: false, right: false };
}

function isEditing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

export function usePilotMovement(
  grid: TerrainGrid | null,
  rules: GameRules | null,
  pilot: boolean,
  bigMapOpen: boolean,
  send: (frame: ClientFrame) => void,
): void {
  const heading = useRef(stopped());
  const mapOpen = useRef(bigMapOpen);
  useLayoutEffect(() => {
    mapOpen.current = bigMapOpen;
    if (bigMapOpen) heading.current = stopped();
  }, [bigMapOpen]);

  useEffect(() => {
    if (!pilot || !grid || !rules) return;
    const walkable = (tile: Tile) => {
      const terrain = terrainAt(grid, tile);
      return terrain !== null && walkableTerrain[terrain];
    };
    function keyDown(event: KeyboardEvent) {
      const direction = directions[event.key.toLowerCase()];
      if (!direction || mapOpen.current || isEditing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.repeat) return;
      event.preventDefault();
      heading.current[direction] = true;
    }
    function keyUp(event: KeyboardEvent) {
      const direction = directions[event.key.toLowerCase()];
      if (direction) heading.current[direction] = false;
    }
    function stop() { heading.current = stopped(); }
    function focusIn(event: FocusEvent) { if (isEditing(event.target)) stop(); }

    let previousTime = performance.now();
    let lastMove = previousTime;
    let lastSend = -Infinity;
    let previousPos: Pos | null = getLiveWorldSnap().localPos;
    let obsoleteStatus: SelfStatus | null = null;
    let pending = false;
    let raf: number;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const world = getLiveWorldSnap();
      const pos = world.localPos;
      // Do not catch up a suspended tab or a long stall with one large movement.
      const dt = Math.min(0.1, Math.max(0, (now - previousTime) / 1000));
      previousTime = now;
      if (world.connection.kind !== "live" || world.connection.role !== "Pilot" || !pos || !world.self) {
        stop();
        pending = false;
        return;
      }
      if (pos !== previousPos) {
        // A correction or teleport supersedes our unsent step and any older Status.
        pending = false;
        obsoleteStatus = world.self;
        lastMove = now;
      }
      previousPos = pos;
      const next = mapOpen.current ? pos : advance(pos, heading.current, dt, rules, walkable);
      if (next !== pos) {
        lastMove = now;
        pending = true;
        previousPos = next;
        setLiveWorld({ ...world, localPos: next });
      }
      if (pending && now - lastSend >= 100) {
        send({ kind: "Step", pos: next });
        lastSend = now;
        pending = false;
      }
      const serverPos = world.self.avatar.pos;
      if (world.self !== obsoleteStatus && now - lastMove >= 300 && Math.hypot(next.x - serverPos.x, next.y - serverPos.y) > 0.5) {
        previousPos = serverPos;
        setLiveWorld({ ...world, localPos: serverPos });
      }
    };

    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", stop);
    document.addEventListener("focusin", focusIn);
    document.addEventListener("visibilitychange", stop);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", stop);
      document.removeEventListener("focusin", focusIn);
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }, [pilot, grid, rules, send]);
}
