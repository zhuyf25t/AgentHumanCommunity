import { tileCenter } from "@/shared/map/camera";
// 大地图浮层：滚轮缩放、点击选点、输入坐标、穿越确认（README §11.1）。
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { SelfStatusSchema, TeleportRequestSchema, type GameRules, type MapMeta, type SelfStatus, type Tile } from "@/infrastructure/contract";
import { sendJson } from "@/infrastructure/httpClient";
import type { CommandState, Failure } from "@/shared/commandState";
import { setLiveWorld, useLiveWorld } from "@/shared/stores/liveWorldStore";
import { fractionToTile, parseTileInput, tileToFraction } from "../functions/mapProjection";
import { terrainAt, walkableTerrain, type TerrainGrid } from "@/shared/map/tiledMap";
import { teleportCost } from "../functions/pilot";
import { TerrainPreview } from "./MinimapCorner";

type Props = {
  map: MapMeta;
  rules: GameRules;
  grid: TerrainGrid | null;
  you: Tile | null;
  zoom: number;
  selected: Tile | null;
  onSelect: (tile: Tile) => void;
  onWheel: (deltaY: number) => void;
  onClose: () => void;
};

function teleportError(failure: Failure): string {
  if (failure.kind === "command") {
    switch (failure.error.kind) {
      case "NotEnoughMp": return "蓝不够了";
      case "Invalid": return "这里不能穿越";
      case "Conflict": return "角色不在世界中，请刷新";
    }
  }
  return "网络或服务器异常";
}

export function BigMapOverlay({ map, rules, grid, you, zoom, selected, onSelect, onWheel, onClose }: Props) {
  const [xText, setXText] = useState("");
  const [yText, setYText] = useState("");
  const typed = parseTileInput(xText, yText, map);

  const { connection, localPos, self } = useLiveWorld();
  const cost = localPos && selected ? teleportCost(localPos, selected, rules) : null;
  const terrain = grid && selected ? terrainAt(grid, selected) : null;
  const [teleport, setTeleport] = useState<CommandState<SelfStatus>>({ kind: "idle" });
  const pending = teleport.kind === "submitting";
  const canTeleport = connection.kind === "live" && connection.role === "Pilot" && terrain !== null
    && walkableTerrain[terrain] && self !== null && cost !== null && self.mp >= cost;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function choose(tile: Tile) {
    if (pending) return;
    setTeleport({ kind: "idle" });
    onSelect(tile);
  }

  async function confirmTeleport() {
    if (!canTeleport || pending || selected === null) return;
    const request = TeleportRequestSchema.safeParse({ target: selected });
    if (!request.success) {
      setTeleport({ kind: "failed", failure: { kind: "command", error: { kind: "Invalid", field: "target", reason: "目的地坐标无效" } } });
      return;
    }
    setTeleport({ kind: "submitting" });
    const result = await sendJson("POST", "/api/v1/world/teleport", request.data, SelfStatusSchema);
    if (result.kind === "succeeded") {
      const arrived = result.result;
      setLiveWorld((state) => state.self?.avatar.accountId === arrived.avatar.accountId
        ? { ...state, self: arrived, localPos: tileCenter(arrived.avatar.tile) }
        : state);
      if (mounted.current) onClose();
    } else if (mounted.current) {
      setTeleport(result);
    }
  }

  const onSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    if (pending) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const tile = fractionToTile((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, map);
    choose(tile);
    setXText(String(tile.x));
    setYText(String(tile.y));
  };

  const viewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    function zoomAtWheel(event: WheelEvent) {
      event.preventDefault();
      event.stopPropagation();
      onWheel(event.deltaY);
    }
    element.addEventListener("wheel", zoomAtWheel, { passive: false });
    return () => element.removeEventListener("wheel", zoomAtWheel);
  }, [onWheel]);

  const youMark = you === null ? null : tileToFraction(you, map);
  const selectedMark = selected === null ? null : tileToFraction(selected, map);

  return (
    <div data-testid="big-map" className="absolute inset-0 z-20 flex items-center justify-center bg-ink/40">
      <section className="pixel-panel flex h-[82vh] w-[82vw] flex-col p-3">
        <header className="mb-2 flex items-center justify-between">
          <h2 className="text-base">大地图</h2>
          <span className="text-xs opacity-70">滚轮缩放 · 点击选点 · Esc 关闭 · 缩放 {zoom.toFixed(2)}×</span>
          <button type="button" className="pixel-button" onClick={onClose}>
            关闭
          </button>
        </header>

        <div ref={viewport} data-testid="big-map-viewport" className="relative flex-1 overflow-auto border-2 border-ink bg-paper-deep">
          <div
            data-testid="big-map-surface"
            className="map-surface relative cursor-crosshair"
            style={{ width: `${zoom * 100}%`, aspectRatio: `${map.width} / ${map.height}` }}
            onClick={onSurfaceClick}
          >
            {grid !== null && <TerrainPreview grid={grid} testId="big-map-canvas" />}
            {youMark !== null && (
              <span
                className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-2 border-ink bg-human"
                style={{ left: `${youMark.fx * 100}%`, top: `${youMark.fy * 100}%` }}
                title="你"
              />
            )}
            {selectedMark !== null && (
              <span
                data-testid="big-map-selected"
                className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 border-2 border-dashed border-ink"
                style={{ left: `${selectedMark.fx * 100}%`, top: `${selectedMark.fy * 100}%` }}
              />
            )}
          </div>
        </div>

        <footer className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1">
            X
            <input data-testid="coord-x" className="pixel-panel w-20 px-1" inputMode="numeric" value={xText} onChange={(e) => setXText(e.target.value)} />
          </label>
          <label className="flex items-center gap-1">
            Y
            <input data-testid="coord-y" className="pixel-panel w-20 px-1" inputMode="numeric" value={yText} onChange={(e) => setYText(e.target.value)} />
          </label>
          <button type="button" className="pixel-button" disabled={typed === null || pending} onClick={() => typed !== null && choose(typed)}>
            定位
          </button>
          <span data-testid="selected-label" className="ml-2">
            目的地：{selected === null ? "未选择" : `(${selected.x}, ${selected.y})`}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {cost !== null && <span data-testid="teleport-cost">消耗 {Math.ceil(cost)} MP</span>}
            <button type="button" data-testid="teleport-confirm" className="pixel-button" disabled={!canTeleport || pending}
              title={connection.kind === "live" && connection.role === "Monitor" ? "角色由 Agent 托管" : undefined}
              onClick={confirmTeleport}>
              {pending ? "穿越中…" : "确认穿越"}
            </button>
          </div>
          {teleport.kind === "failed" && (
            <p data-testid="teleport-error" role="alert" className="w-full text-right text-sm">{teleportError(teleport.failure)}</p>
          )}
          <span className="w-full text-[11px] opacity-70">{map.attribution}</span>
        </footer>
      </section>
    </div>
  );
}
