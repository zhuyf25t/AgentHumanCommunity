/** 将指定的连续地图坐标对齐视口中心，返回地图左上角的像素坐标。 */
export function cameraOrigin(
  center: { x: number; y: number },
  viewport: { width: number; height: number },
  tilePx: number,
): { x: number; y: number } {
  return {
    x: viewport.width / 2 - center.x * tilePx,
    y: viewport.height / 2 - center.y * tilePx,
  };
}
