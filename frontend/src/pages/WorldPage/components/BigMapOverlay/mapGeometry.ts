import type { MapMeta } from '../../../../apis/world/objects/campus/MapMeta'

export function geometry(map: MapMeta, width: number, height: number, zoom: number) {
  const scale = Math.min(width / map.width, height / map.height) * zoom
  const w = map.width * scale
  const h = map.height * scale
  return { width: w, height: h, left: Math.max(0, (width - w) / 2), top: Math.max(0, (height - h) / 2) }
}

// 浏览器可能按整像素取整滚动值，优先保持指针下的格号。
export function anchorScroll(
  fraction: number, pointer: number, size: number, offset: number, cells: number
): number {
  if (size <= 0) return 0
  const ideal = fraction * size + offset - pointer
  const nearest = Math.round(ideal)
  const other = nearest > ideal ? Math.floor(ideal) : Math.ceil(ideal)
  const sameCell = (scroll: number) =>
    Math.floor((scroll + pointer - offset) / size * cells) === Math.floor(fraction * cells)
  return sameCell(nearest) || !sameCell(other) ? nearest : other
}
