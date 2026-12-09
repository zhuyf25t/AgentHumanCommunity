import { useEffect } from "react";
import type { ClientFrame, Facing, GameRules, Tile } from "@/infrastructure/contract";
import { tileCenter, type Pos } from "@/shared/map/camera";
import { terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { getLiveWorldSnap, setLiveWorld, subscribeLiveWorld } from "@/shared/stores/liveWorldStore";
import { interpolate, nextTile, replayAfterRewind, type PendingStep } from "../functions/pilot";

/** 发出未确认的输入最多记这么多步；服务器不回 ack（旧版本）时也不会无限增长。 */
const maxPending = 32;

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
    // 只在走一步的过程中逐帧插值；其余时候等状态变化（服务器回复、别人移动）或按键再叫醒，
    // 不让一个空转的 requestAnimationFrame 逼浏览器每帧重新合成整页（2026-12-09 实测空闲 CPU 约 12%）。
    let animation = 0;
    const wake = () => { if (!animation) animation = requestAnimationFrame(tick); };
    let stepTimer: number | undefined;
    // 066：每个 Walk 带递增序号。起点取当前毫秒数，保证比这个标签页（或上一个 Pilot 标签页）之前发过的序号都大。
    let seq = Date.now();
    let pending: PendingStep[] = [];
    let lastAck = getLiveWorldSnap().ack;
    let lastRewind = getLiveWorldSnap().rewind;

    const paint = (pos: Pos) => {
      lastPos = pos;
      setLiveWorld(state => ({ ...state, localPos: pos }));
    };
    const canEnter = (tile: Tile) => {
      const terrain = terrainAt(map, tile);
      return Boolean(terrain && walkableTerrain[terrain]) &&
        !Array.from(getLiveWorldSnap().others.values()).some(a => a.tile.x === tile.x && a.tile.y === tile.y);
    };
    function begin(dir: Facing, time: number) {
      const state = getLiveWorldSnap();
      const from = state.localPos;
      if (!from || !state.self || state.connection.kind !== "live" || state.connection.role !== "Pilot") return;
      const target = nextTile({ x: Math.floor(from.x), y: Math.floor(from.y) }, dir);
      stride = { from, to: canEnter(target) ? tileCenter(target) : from, start: time, manual: true };
      seq += 1;
      pending = [...pending, { seq, dir }].slice(-maxPending);
      send({ kind: "Walk", dir, seq });
      wake();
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

    function tick(now: number) {
      animation = 0;
      step(now);
      if (stride) wake();
    }
    const step = (now: number) => {
      const state = getLiveWorldSnap();
      if (state.ack !== lastAck) {
        lastAck = state.ack;
        const acked = lastAck;
        if (acked !== undefined) pending = pending.filter(step => step.seq > acked);
      }
      if (state.rewind && state.rewind !== lastRewind) {
        // 066: an authoritative rewind. Replay inputs the server had not received yet instead of dropping them.
        lastRewind = state.rewind;
        const replay = replayAfterRewind(state.rewind.tile, pending, state.rewind.seq, canEnter);
        pending = replay.remaining;
        queued = null;
        lastPos = state.localPos;
        if (stride?.manual) {
          stride.from = tileCenter(replay.from);
          stride.to = tileCenter(replay.to);
        } else {
          stride = null;
          paint(tileCenter(replay.to));
        }
      }
      if (state.localPos !== lastPos) {
        // Teleport and reconnect invalidate the local interpolation and every unconfirmed prediction.
        lastPos = state.localPos;
        pending = [];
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
    const unsubscribe = subscribeLiveWorld(wake);
    wake();
    return () => {
      unsubscribe();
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
