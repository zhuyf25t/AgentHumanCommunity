// 大地图浮层：滚轮缩放、点击选点、输入坐标、穿越确认（README §11.1）。
// M0：穿越按钮禁用（world/teleport 在 M1 接入），其余交互完整可用。
import { useState, type MouseEvent, type WheelEvent } from "react";
import type { MapMeta, Tile } from "@/infrastructure/contract";
import { fractionToTile, parseTileInput, tileToFraction } from "../functions/mapProjection";
import type { TerrainGrid } from "../functions/tiledMap";
import { TerrainPreview } from "./MinimapCorner";

type Props = {
  map: MapMeta;
  grid: TerrainGrid | null;
  you: Tile | null;
  zoom: number;
  selected: Tile | null;
  onSelect: (tile: Tile) => void;
  onWheel: (deltaY: number) => void;
  onClose: () => void;
};

export function BigMapOverlay({ map, grid, you, zoom, selected, onSelect, onWheel, onClose }: Props) {
  const [xText, setXText] = useState("");
  const [yText, setYText] = useState("");
  const typed = parseTileInput(xText, yText, map);

  const onSurfaceClick = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const tile = fractionToTile((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height, map);
    onSelect(tile);
    setXText(String(tile.x));
    setYText(String(tile.y));
  };

  const onSurfaceWheel = (event: WheelEvent<HTMLDivElement>) => onWheel(event.deltaY);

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

        <div data-testid="big-map-viewport" className="relative flex-1 overflow-auto border-2 border-ink bg-paper-deep" onWheel={onSurfaceWheel}>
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
          <button type="button" className="pixel-button" disabled={typed === null} onClick={() => typed !== null && onSelect(typed)}>
            定位
          </button>
          <span data-testid="selected-label" className="ml-2">
            目的地：{selected === null ? "未选择" : `(${selected.x}, ${selected.y})`}
          </span>
          <button type="button" data-testid="teleport-confirm" className="pixel-button ml-auto" disabled title="穿越在 M1 接入">
            确认穿越
          </button>
          <span className="w-full text-[11px] opacity-70">{map.attribution}</span>
        </footer>
      </section>
    </div>
  );
}
