// 纯函数：地图坐标 ↔ 小地图/大地图上的相对位置。不读 store、不发请求。
import type { MapMeta, Tile } from "@/infrastructure/contract";

export const zoomLimits = { min: 1, max: 6, step: 1.25 } as const;

/** 右上角小地图的尺寸：宽度固定，高度按地图长宽比。 */
export const minimapWidthPx = 184;
export function minimapHeightPx(map: MapMeta | null): number {
  return map === null ? 138 : Math.round((minimapWidthPx * map.height) / map.width);
}

/** 格子中心在地图上的相对位置（0..1）。 */
export function tileToFraction(tile: Tile, map: MapMeta): { fx: number; fy: number } {
  return { fx: (tile.x + 0.5) / map.width, fy: (tile.y + 0.5) / map.height };
}

/** 相对位置（0..1）→ 格子；越界时夹到地图边缘。 */
export function fractionToTile(fx: number, fy: number, map: MapMeta): Tile {
  const clamp = (value: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(value * size)));
  return { x: clamp(fx, map.width), y: clamp(fy, map.height) };
}

/** 滚轮：向上放大、向下缩小，夹在 zoomLimits 内。 */
export function nextZoom(zoom: number, wheelDeltaY: number): number {
  const scaled = wheelDeltaY < 0 ? zoom * zoomLimits.step : zoom / zoomLimits.step;
  return Math.min(zoomLimits.max, Math.max(zoomLimits.min, scaled));
}

/** 坐标输入框 → 格子；不是整数或越界时返回 null。 */
export function parseTileInput(xText: string, yText: string, map: MapMeta): Tile | null {
  const parse = (text: string, size: number) => {
    const trimmed = text.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return value < size ? value : null;
  };
  const x = parse(xText, map.width);
  const y = parse(yText, map.height);
  return x === null || y === null ? null : { x, y };
}
