import { useEffect } from "react";
import type { ClientFrame, Facing, GameRules } from "@/infrastructure/contract";
import { tileCenter, type Pos } from "@/shared/map/camera";
import { terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { getLiveWorldSnap, setLiveWorld } from "@/shared/stores/liveWorldStore";
import { interpolate, nextTile } from "../functions/pilot";

const directions: Partial<Record<string, Facing>> = {
  w: "N", arrowup: "N", d: "E", arrowright: "E", s: "S", arrowdown: "S", a: "W", arrowleft: "W",
};

function isEditing(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));
}

export function usePilotMovement(grid: TerrainGrid | null, rules: GameRules | null, pilot: boolean,
  bigMapOpen: boolean, send: (frame: ClientFrame) => void): void {
  useEffect(() => {
    if (!pilot || !grid || !rules) return;
    const map = grid;
    const duration = 1000 / rules.walkSpeedTilesPerSec;
    const held = new Map<string, Facing>();
    let stride: { from: Pos; to: Pos; start: number; manual: boolean } | null = null;
    let lastPos = getLiveWorldSnap().localPos;
    let lastSelf = getLiveWorldSnap().self;
    let queued: Facing | null = null;
    let animation: number;
    let stepTimer: number | undefined;

    const paint = (pos: Pos) => {
      lastPos = pos;
      setLiveWorld(state => ({ ...state, localPos: pos }));
    };
    function begin(dir: Facing, time: number) {
      const state = getLiveWorldSnap();
      const from = state.localPos;
      if (!from || !state.self || state.connection.kind !== "live" || state.connection.role !== "Pilot") return;
      const target = nextTile({ x: Math.floor(from.x), y: Math.floor(from.y) }, dir);
      const terrain = terrainAt(map, target);
      const occupied = Array.from(state.others.values()).some(a => a.tile.x === target.x && a.tile.y === target.y);
      stride = { from, to: terrain && walkableTerrain[terrain] && !occupied ? tileCenter(target) : from, start: time, manual: true };
      send({ kind: "Walk", dir });
      // The 250 ms input cadence is independent of GPU frame delivery.
      stepTimer = window.setTimeout(finishManual, Math.max(0, time + duration - performance.now()));
    }
    function finishManual() {
      const step = stride;
      if (!step?.manual) return;
      const state = getLiveWorldSnap();
      if (state.localPos === lastPos) paint(step.to);
      else lastPos = state.localPos;
      stride = null;
      const next = queued ?? Array.from(held.values()).at(-1);
      queued = null;
      if (next) begin(next, Math.max(step.start + duration, performance.now() - 16));
    }
    function keyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      const dir = directions[key];
      if (!dir || bigMapOpen || isEditing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      if (event.repeat || held.has(key)) return;
      held.set(key, dir);
      if (stride?.manual) queued = dir;
      else begin(dir, performance.now());
    }
    function keyUp(event: KeyboardEvent) { held.delete(event.key.toLowerCase()); }
    function release() { held.clear(); queued = null; }
    function focus(event: FocusEvent) { if (isEditing(event.target)) release(); }

    const tick = (now: number) => {
      animation = requestAnimationFrame(tick);
      const state = getLiveWorldSnap();
      if (state.localPos !== lastPos) {
        // Teleport, reconnect and authoritative correction invalidate the local interpolation.
        lastPos = state.localPos;
        if (!stride?.manual) stride = null;
        else {
          // Hold this corrected tile until the current input interval ends.
          stride.from = lastPos ?? stride.from;
          stride.to = stride.from;
        }
        queued = null;
      }
      if (!state.self || !lastPos) return;
      if (state.self !== lastSelf) {
        const self = state.self;
        const arrived = tileCenter(self.avatar.tile);
        if (!stride?.manual) {
          if (self.route) {
            stride = { from: arrived, to: tileCenter(nextTile(self.avatar.tile, self.avatar.facing)), start: now, manual: false };
          } else if (lastSelf?.route || stride) {
            stride = null;
            paint(arrived);
          }
        }
        lastSelf = self;
      }
      if (stride) {
        const step = stride;
        const elapsed = now - step.start;
        paint(interpolate(step.from, step.to, elapsed / duration));
        if (!step.manual && elapsed >= duration) stride = null;
      }
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", release);
    document.addEventListener("focusin", focus);
    document.addEventListener("visibilitychange", release);
    animation = requestAnimationFrame(tick);
    return () => {
      window.clearTimeout(stepTimer);
      cancelAnimationFrame(animation);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("visibilitychange", release);
    };
  }, [grid, rules, pilot, bigMapOpen, send]);
}
