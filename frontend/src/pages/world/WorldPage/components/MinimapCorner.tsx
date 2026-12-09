// 右上角常驻小地图：显示整张地图与"你"的位置；点击打开大地图（README §11.1）。
import { memo, useLayoutEffect, useRef } from "react";
import type { TerrainGrid } from "@/shared/map/tiledMap";
import { paintMinimap } from "@/art/terrain";
import { useSocial } from "@/shared/stores/socialStore";
import { nearestCrowd, setInvisible, useCrowdPolling, useCrowds } from "@/shared/stores/crowdStore";
import { circleStyle } from "../functions/circles";
import type { MapMeta, Tile } from "@/infrastructure/contract";
import { minimapHeightPx, minimapWidthPx, tileToFraction } from "../functions/mapProjection";

type Props = { map: MapMeta | null; grid: TerrainGrid | null; you: Tile | null; onOpen: () => void; signedIn?: boolean };

/** 人群点的边长（px）：人越多越大。 */
export const crowdDotPx = (count: number): number => (count >= 5 ? 11 : count >= 2 ? 8 : 6);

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
  && a.you?.x === b.you?.x && a.you?.y === b.you?.y && a.signedIn === b.signedIn);

function MinimapCornerView({ map, grid, you, onOpen, signedIn = false }: Props) {
  const { relations } = useSocial();
  useCrowdPolling(signedIn);
  const { crowds, invisible, loaded } = useCrowds();
  const nearest = nearestCrowd(crowds, you);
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
        data-testid="minimap-open"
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
        {map !== null && crowds.map((crowd) => {
          const { fx, fy } = tileToFraction(crowd.center, map);
          const size = crowdDotPx(crowd.count);
          return (
            <span key={`${crowd.center.x},${crowd.center.y}`} data-testid="minimap-crowd" data-count={crowd.count}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#3a2400] bg-[#f5b942]/85"
              style={{ left: `${fx * 100}%`, top: `${fy * 100}%`, width: size, height: size }} />
          );
        })}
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
      {signedIn && loaded && (
        <div className="mt-0.5 flex items-center justify-between gap-2 px-0.5 text-[11px]">
          {nearest ? (
            <span data-testid="crowd-arrow" title={`最近的人群在 (${nearest.crowd.center.x}, ${nearest.crowd.center.y})，打开大地图可以穿越过去`}>
              <span aria-hidden="true" className="inline-block text-[#f5b942]" style={{ transform: `rotate(${nearest.angle}deg)` }}>➜</span>
              {" "}{nearest.crowd.count} 人 · {nearest.distance} 格
            </span>
          ) : <span className="text-muted">{crowds.length > 0 ? "人群就在附近" : "暂时没有别人在线"}</span>}
          <button type="button" data-testid="map-invisible" aria-pressed={invisible}
            title={invisible ? "别人的小地图看不到你；点一下恢复" : "让别人的小地图不显示你"}
            className={`rounded px-1 ${invisible ? "bg-raise-2 text-text" : "text-muted hover:text-text"}`}
            onClick={() => void setInvisible(!invisible)}>{invisible ? "隐身中" : "隐身"}</button>
        </div>
      )}
    </section>
  );
}
