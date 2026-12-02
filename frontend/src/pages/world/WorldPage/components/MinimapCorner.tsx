// 右上角常驻小地图：显示整张地图与"你"的位置；点击打开大地图（README §11.1）。
import { memo, useLayoutEffect, useRef } from "react";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import { paintMinimap } from "@/art/terrain";
import { useSocial } from "@/shared/stores/socialStore";
import { circleStyle } from "../functions/circles";
import type { MapMeta, Tile } from "@/infrastructure/contract";
import { minimapHeightPx, minimapWidthPx, tileToFraction } from "../functions/mapProjection";

type Props = { map: MapMeta | null; grid: TerrainGrid | null; you: Tile | null; onOpen: () => void };

export function TerrainPreview({ grid, testId }: { grid: TerrainGrid; testId: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const image = context.createImageData(grid.width, grid.height);
    image.data.set(paintMinimap(grid).data);   // 与世界画布同一套配色（src/art）
    context.putImageData(image, 0, 0);
  }, [grid]);

  return (
    <canvas
      ref={canvas}
      data-testid={testId}
      aria-hidden="true"
      className="terrain-preview pointer-events-none absolute inset-0 h-full w-full"
      width={grid.width}
      height={grid.height}
    />
  );
}

export const MinimapCorner = memo(MinimapCornerView, (a, b) => a.map === b.map && a.grid === b.grid && a.onOpen === b.onOpen
  && a.you?.x === b.you?.x && a.you?.y === b.you?.y);

function MinimapCornerView({ map, grid, you, onOpen }: Props) {
  const { relations } = useSocial();
  const widthPx = minimapWidthPx;
  const heightPx = minimapHeightPx(map);
  const marker = map !== null && you !== null ? tileToFraction(you, map) : null;
  const circles = map && relations ? relations.circles.flatMap((circle) => {
    const style = circleStyle(circle.phase);
    return style ? [{ circle, style, ...tileToFraction(circle.center, map) }] : [];
  }) : [];
  // 定位百分比以按钮边框内侧为准；10 px 与 8 px 两个方块的半边长之和为 9 px。
  const overlapsCircle = map !== null && you !== null && circles.some(({ circle }) =>
    Math.abs(you.x - circle.center.x) * (widthPx - 4) < 9 * map.width &&
    Math.abs(you.y - circle.center.y) * (heightPx - 4) < 9 * map.height);
  const youSize = overlapsCircle ? "h-1 w-1 border" : "h-2.5 w-2.5 border-2";
  return (
    <section data-testid="minimap" className="pixel-panel absolute right-3 top-3 z-10 p-1.5 max-[640px]:hidden">
      <button
        type="button"
        onClick={onOpen}
        title="点击或按 M 打开大地图"
        className="map-surface relative block cursor-zoom-in overflow-hidden rounded-[8px]"
        style={{ width: widthPx, height: heightPx }}
      >
        {grid !== null && <TerrainPreview grid={grid} testId="minimap-canvas" />}
        {circles.map(({ circle, style, fx, fy }) => (
          <span key={circle.id} data-testid="minimap-circle" data-circle={circle.id} data-phase={circle.phase.kind}
            title={circle.name} className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 border-2"
            style={{
              left: `${fx * 100}%`, top: `${fy * 100}%`, borderColor: style.color,
              backgroundColor: style.dashed ? "transparent" : style.color,
            }} />
        ))}
        {marker !== null && (
          <span
            data-testid="minimap-you"
            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-[2px] border-white bg-human shadow-[0_0_0_1px_rgb(0_0_0/0.5)] ${youSize}`}
            style={{ left: `${marker.fx * 100}%`, top: `${marker.fy * 100}%` }}
          />
        )}
      </button>
      <div className="mt-1 flex justify-between px-0.5 text-[11px]">
        <span data-testid="minimap-coords" className="font-[family-name:var(--font-hud)]">{you === null ? "—" : `(${you.x}, ${you.y})`}</span>
        <span className="text-muted">M · 大地图</span>
      </div>
    </section>
  );
}
