// 昼夜：按本地时钟给世界蒙一层天色。纯函数，画布每帧调用。
export type Sky = { r: number; g: number; b: number; a: number; label: string; lamp: number };

// 关键帧（小时，颜色，不透明度，灯光强度 0–1）。相邻帧之间线性过渡，0 点与 24 点相接。
const KEYS: ReadonlyArray<readonly [number, readonly [number, number, number], number, number, string]> = [
  [0, [10, 16, 46], 0.46, 1, "深夜"],
  [4.5, [10, 16, 46], 0.46, 1, "深夜"],
  [6, [255, 150, 90], 0.16, 0.3, "清晨"],
  [7.5, [255, 214, 160], 0, 0, "上午"],
  [12, [255, 240, 210], 0, 0, "中午"],
  [16.5, [255, 214, 160], 0, 0, "下午"],
  [18, [242, 110, 70], 0.18, 0.2, "傍晚"],
  [19.5, [40, 36, 96], 0.32, 0.8, "入夜"],
  [21.5, [10, 16, 46], 0.42, 1, "夜晚"],
  [24, [10, 16, 46], 0.46, 1, "深夜"],
];

/** hour 为 0–24 的小数小时（如 18.5 = 18:30）。 */
export function skyAt(hour: number): Sky {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && (KEYS[i + 1]?.[0] ?? 24) <= h) i++;
  const [h0, c0, a0, l0, label0] = KEYS[i]!, [h1, c1, a1, l1, label1] = KEYS[i + 1]!;
  const k = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
  const mix = (x: number, y: number) => x + (y - x) * k;
  return { r: Math.round(mix(c0[0], c1[0])), g: Math.round(mix(c0[1], c1[1])), b: Math.round(mix(c0[2], c1[2])),
    a: +mix(a0, a1).toFixed(3), lamp: +mix(l0, l1).toFixed(3), label: k < 0.5 ? label0 : label1 };
}

/** 页面地址里的 ?hour=21.5 可以固定时刻（截图、演示用）；自动化浏览器默认正午，保证像素断言与时刻无关；否则用本地时钟。 */
export function clockHour(now: Date = new Date(), search: string = typeof location === "undefined" ? "" : location.search,
  automated: boolean = typeof navigator !== "undefined" && navigator.webdriver === true): number {
  const params = new URLSearchParams(search), fixed = Number(params.get("hour"));
  if (params.has("hour") && Number.isFinite(fixed)) return fixed;
  if (automated) return 12;
  return now.getHours() + now.getMinutes() / 60;
}
