// 像素缓冲：所有素材都画进 RGBA 数组（纯函数，可在 Node 中测试），渲染边缘再把它变成纹理。
export type PixelImage = { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray };
export type Rgba = readonly [number, number, number, number];

export function createImage(width: number, height: number): PixelImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

const colorCache = new Map<string, Rgba>();

/** 支持 "#rrggbb" 与 "rgba(r,g,b,a)"（a 为 0–1）。 */
export function parseColor(color: string): Rgba {
  const hit = colorCache.get(color);
  if (hit) return hit;
  let out: Rgba;
  if (color.startsWith("#") && color.length === 7) {
    const n = parseInt(color.slice(1), 16);
    out = [n >> 16, (n >> 8) & 255, n & 255, 255];
  } else {
    const m = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(color);
    if (!m) throw new Error(`无法解析的颜色：${color}`);
    out = [Number(m[1]), Number(m[2]), Number(m[3]), Math.round(Number(m[4]) * 255)];
  }
  colorCache.set(color, out);
  return out;
}

/** k > 0 变亮（向白色靠近），k < 0 变暗。 */
export function shade(hex: string, k: number): string {
  const [r, g, b] = parseColor(hex);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return "#" + ((1 << 24) | (f(r) << 16) | (f(g) << 8) | f(b)).toString(16).slice(1);
}

/** 确定性的伪随机数 [0, 1)：同样的输入永远得到同样的画面。 */
export function rnd(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 填充矩形（自动裁剪；半透明颜色按 source-over 混合）。 */
export function fillRect(img: PixelImage, x: number, y: number, w: number, h: number, color: string): void {
  const [r, g, b, a] = parseColor(color);
  const x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(img.width, x + w), y1 = Math.min(img.height, y + h);
  const d = img.data;
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) {
      const o = (j * img.width + i) * 4;
      if (a === 255) { d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255; continue; }
      const sa = a / 255, da = (d[o + 3] ?? 0) / 255, oa = sa + da * (1 - sa);
      if (oa === 0) continue;
      d[o] = (r * sa + (d[o] ?? 0) * da * (1 - sa)) / oa;
      d[o + 1] = (g * sa + (d[o + 1] ?? 0) * da * (1 - sa)) / oa;
      d[o + 2] = (b * sa + (d[o + 2] ?? 0) * da * (1 - sa)) / oa;
      d[o + 3] = oa * 255;
    }
  }
}

/** 实心像素圆（逐行填充，边缘不抗锯齿）。 */
export function disc(img: PixelImage, cx: number, cy: number, r: number, color: string): void {
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(r * r - dy * dy) + 0.35);
    fillRect(img, cx - w, cy + dy, 2 * w + 1, 1, color);
  }
}

/** 读取一个像素（测试与取色用）。 */
export function pixelAt(img: PixelImage, x: number, y: number): Rgba {
  const o = (y * img.width + x) * 4, d = img.data;
  return [d[o] ?? 0, d[o + 1] ?? 0, d[o + 2] ?? 0, d[o + 3] ?? 0];
}
