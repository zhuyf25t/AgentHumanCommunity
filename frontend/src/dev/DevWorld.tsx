// 模拟模式 /dev/world（只在开发构建中注册，README §18.5 / F1）：不连后端，用示例数据驱动真正的世界画布。
// WASD / 方向键按格走（每格 250 ms），示例玩家每隔几秒随机走一格；Agent 示例显示血条。
import { useEffect, useMemo, useRef, useState } from "react";
import type { AvatarView, Facing, WorldInfo } from "@/infrastructure/contract";
import { mapText } from "@/infrastructure/mapAsset";
import { ActionBar } from "@/pages/world/WorldPage/components/ActionBar";
import { MinimapCorner } from "@/pages/world/WorldPage/components/MinimapCorner";
import { PlayerCardHud } from "@/pages/world/WorldPage/components/PlayerCardHud";
import { WorldViewport } from "@/pages/world/WorldPage/components/WorldViewport";
import type { Pos } from "@/shared/map/camera";
import { parseTerrainGrid, terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { setCards } from "@/shared/stores/cardStore";
import { setCircles } from "@/shared/stores/circleStore";
import { devCards, devCircles, devPeople, devRules, devSelf } from "./fixtures";

const STEP_MS = 250;
const DIRS: Readonly<Record<Facing, readonly [number, number]>> = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const KEYS: Readonly<Record<string, Facing>> = { KeyW: "N", ArrowUp: "N", KeyS: "S", ArrowDown: "S", KeyA: "W", ArrowLeft: "W", KeyD: "E", ArrowRight: "E" };

const walkable = (grid: TerrainGrid, x: number, y: number) => {
  const t = terrainAt(grid, { x, y });
  return t !== null && walkableTerrain[t];
};
function nearestWalkable(grid: TerrainGrid, x: number, y: number): { x: number; y: number } {
  for (let r = 0; r < 8; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (walkable(grid, x + dx, y + dy)) return { x: x + dx, y: y + dy };
  }
  return { x, y };
}

export default function DevWorld() {
  const parsed = useMemo(() => parseTerrainGrid(mapText), []);
  const grid = parsed.kind === "ok" ? parsed.grid : null;
  const info = useMemo((): WorldInfo | null => grid && ({
    map: { version: grid.version, width: grid.width, height: grid.height, tileSize: grid.tileSize, spawn: grid.spawn, attribution: "© OpenStreetMap contributors (ODbL)" },
    rules: devRules,
  }), [grid]);

  const [others, setOthers] = useState<ReadonlyMap<string, AvatarView>>(new Map());
  const [self, setSelf] = useState<AvatarView | null>(null);
  const [you, setYou] = useState<Pos | null>(null);
  const othersRef = useRef(others);
  othersRef.current = others;

  useEffect(() => {
    if (!grid) return;
    document.documentElement.style.overflow = "hidden";
    setCards(devCards());
    setCircles({ nearby: devCircles(grid.spawn), syncedAt: Date.now() });
    const start = new Map<string, AvatarView>();
    for (const p of devPeople) {
      const t = nearestWalkable(grid, grid.spawn.x + p.dx, grid.spawn.y + p.dy);
      start.set(p.id, { accountId: p.id, tile: t, facing: "S", controller: p.agent ? { kind: "Agent", hp: 60 + (p.dx * 7 + 40) % 40 } : { kind: "Human" } });
    }
    setOthers(start);
    setSelf({ accountId: devSelf.id, tile: grid.spawn, facing: "S", controller: { kind: "Human" } });
    setYou({ x: grid.spawn.x + 0.5, y: grid.spawn.y + 0.5 });
    return () => { document.documentElement.style.overflow = ""; setCards(null); setCircles(null); };
  }, [grid]);

  // 示例玩家：每 1.2–3.2 秒随机走一格，不离开出生点附近 6 格。
  useEffect(() => {
    if (!grid) return;
    const timer = window.setInterval(() => {
      setOthers(prev => {
        const next = new Map(prev);
        for (const [id, a] of prev) {
          if (Math.random() < 0.55) continue;
          const dir = (["N", "S", "E", "W"] as const)[Math.floor(Math.random() * 4)] ?? "S";
          const [dx, dy] = DIRS[dir];
          const x = a.tile.x + dx, y = a.tile.y + dy;
          const taken = [...next.values()].some(o => o.tile.x === x && o.tile.y === y);
          const far = Math.abs(x - grid.spawn.x) > 6 || Math.abs(y - grid.spawn.y) > 6;
          next.set(id, walkable(grid, x, y) && !taken && !far ? { ...a, tile: { x, y }, facing: dir } : { ...a, facing: dir });
        }
        return next;
      });
    }, 1200);
    return () => window.clearInterval(timer);
  }, [grid]);

  // 自己：按住方向键时每 250 ms 走一格，期间逐帧插值。
  useEffect(() => {
    if (!grid) return;
    const held: Facing[] = [];
    let stride: { from: Pos; to: Pos; start: number } | null = null, frame = 0;
    const step = (dir: Facing) => {
      setSelf(prev => {
        if (!prev) return prev;
        const [dx, dy] = DIRS[dir], x = prev.tile.x + dx, y = prev.tile.y + dy;
        const taken = [...othersRef.current.values()].some(o => o.tile.x === x && o.tile.y === y);
        if (!walkable(grid, x, y) || taken) return { ...prev, facing: dir };
        stride = { from: { x: prev.tile.x + 0.5, y: prev.tile.y + 0.5 }, to: { x: x + 0.5, y: y + 0.5 }, start: performance.now() };
        return { ...prev, tile: { x, y }, facing: dir };
      });
    };
    const tick = (now: number) => {
      if (stride) {
        const k = Math.min(1, (now - stride.start) / STEP_MS);
        setYou({ x: stride.from.x + (stride.to.x - stride.from.x) * k, y: stride.from.y + (stride.to.y - stride.from.y) * k });
        if (k >= 1) { stride = null; const d = held[held.length - 1]; if (d) step(d); }
      }
      frame = requestAnimationFrame(tick);
    };
    const down = (e: KeyboardEvent) => {
      const d = KEYS[e.code];
      if (!d) return;
      e.preventDefault();
      if (!held.includes(d)) held.push(d);
      if (!stride) step(d);
    };
    const up = (e: KeyboardEvent) => { const d = KEYS[e.code]; const i = d ? held.indexOf(d) : -1; if (i >= 0) held.splice(i, 1); };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    frame = requestAnimationFrame(tick);
    return () => { removeEventListener("keydown", down); removeEventListener("keyup", up); cancelAnimationFrame(frame); };
  }, [grid]);

  if (!grid || !info) return <p style={{ padding: 24 }}>地图读取失败</p>;
  return (
    <div data-testid="dev-world" style={{ position: "fixed", inset: 0, background: "#0e151c" }}>
      <WorldViewport load={{ kind: "succeeded", result: info }} grid={grid} error={null} you={you} self={self} previewSelf
        others={others} hpMax={devRules.hpMax} connection={{ kind: "live", role: "Pilot" }} monitorAway={false} />
      <PlayerCardHud session={{ kind: "signedIn", actor: { account: { id: devSelf.id, email: "dev@example.org", handle: devSelf.handle }, via: "Human" } }}
        rules={devRules} delegation="Human" controller={{ kind: "Human" }} />
      <MinimapCorner map={info.map} grid={grid} you={self?.tile ?? null} onOpen={() => undefined} />
      <ActionBar onOpenBigMap={() => undefined} signedIn inWorld role="Pilot" nearby={[]} refresh={() => undefined}
        delegation={null} delegationCommand={{ kind: "idle" }} onToggleDelegation={() => undefined} />
    </div>
  );
}
