// M6.3 地图上的人群：登录后每 10 秒向服务器要一次（按 8×8 格分区的在线人数，不含自己和隐身的人）。
// 小地图、大地图和「最近人群」箭头共用这一份。
import { useEffect } from "react";
import { create } from "zustand";
import { CrowdMapSchema, VisibilitySchema, type Crowd, type Tile } from "@/infrastructure/contract";
import { getJson, sendJson } from "@/infrastructure/httpClient";

type CrowdState = { crowds: Crowd[]; invisible: boolean; loaded: boolean };
const store = create<CrowdState>(() => ({ crowds: [], invisible: false, loaded: false }));
const POLL_MS = 10_000;
let watchers = 0;
let timer: number | undefined;

async function refresh(): Promise<void> {
  const result = await getJson("/api/v1/community/crowds", CrowdMapSchema);
  if (result.kind === "succeeded") store.setState({ crowds: result.result.crowds ?? [], invisible: result.result.invisible, loaded: true });
}

export const useCrowds = (): CrowdState => store();

/** 世界页挂载期间轮询；多处同时使用只起一个定时器。 */
export function useCrowdPolling(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    watchers += 1;
    if (watchers === 1) {
      void refresh();
      timer = window.setInterval(() => void refresh(), POLL_MS);
    }
    return () => {
      watchers -= 1;
      if (watchers === 0) { window.clearInterval(timer); timer = undefined; }
    };
  }, [enabled]);
}

export async function setInvisible(invisible: boolean): Promise<boolean> {
  const result = await sendJson("PUT", "/api/v1/community/visibility", { invisible }, VisibilitySchema);
  if (result.kind !== "succeeded") return false;
  store.setState({ invisible: result.result.invisible });
  return true;
}

/** 离自己最近、且不在自己脚下（8 格以外）的人群；没有时为空。 */
export function nearestCrowd(crowds: Crowd[], you: Tile | null): { crowd: Crowd; distance: number; angle: number } | null {
  if (you === null) return null;
  let best: { crowd: Crowd; distance: number; angle: number } | null = null;
  for (const crowd of crowds) {
    const dx = crowd.center.x - you.x, dy = crowd.center.y - you.y;
    const distance = Math.round(Math.hypot(dx, dy));
    if (distance < 8) continue;
    if (best === null || distance < best.distance) best = { crowd, distance, angle: (Math.atan2(dy, dx) * 180) / Math.PI };
  }
  return best;
}

/** 人群中心附近可以落脚的格：中心本身多半有人站着，先找 2–4 格外能走的格。 */
export function landingNear(center: Tile, walkable: (tile: Tile) => boolean): Tile | null {
  for (let radius = 2; radius <= 4; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const tile = { x: center.x + dx, y: center.y + dy };
        if (walkable(tile)) return tile;
      }
    }
  }
  return walkable(center) ? center : null;
}
