import { memo } from "react";

// 像素小图标（原创，7 px 网格）：导航与 HUD 用。currentColor 填色，crispEdges 保持锐利。
const ICONS = {
  mail: [
    "#######",
    "##...##",
    "#.#.#.#",
    "#..#..#",
    "#.....#",
    "#######",
  ],
  contacts: [
    "..###..",
    "..###..",
    "...#...",
    ".#####.",
    "#.###.#",
    "..#.#..",
    "..#.#..",
  ],
  bell: [
    "...#...",
    "..###..",
    ".#####.",
    ".#####.",
    ".#####.",
    "#######",
    "...#...",
  ],
  agent: [
    "...#...",
    ".#####.",
    "#.###.#",
    "#######",
    "#.....#",
    ".#####.",
  ],
  card: [
    "#######",
    "#.....#",
    "#.#.###",
    "#.#...#",
    "#.#.###",
    "#######",
  ],
  people: [
    ".#...#.",
    "###.###",
    ".#...#.",
    "###.###",
    "#.#.#.#",
  ],
  invite: [
    "..#....",
    ".###.#.",
    "..#.###",
    ".###.#.",
    "#####..",
  ],
  world: [
    "..###..",
    ".#.#.#.",
    "#######",
    "#..#..#",
    "#######",
    ".#.#.#.",
    "..###..",
  ],
  home: [
    "...#...",
    "..###..",
    ".#####.",
    "#######",
    ".#...#.",
    ".#.#.#.",
    ".#.#.#.",
  ],
  chat: [
    "#######",
    "#.....#",
    "#.#.#.#",
    "#.....#",
    "####.##",
    "...##..",
  ],
  circle: [
    "..###..",
    ".#...#.",
    "#.....#",
    "#..#..#",
    "#.....#",
    ".#...#.",
    "..###..",
  ],
  wave: [
    ".#.#.#.",
    ".#.#.#.",
    ".#####.",
    "#######",
    ".#####.",
    "..###..",
  ],
  map: [
    "###.###",
    "#.###.#",
    "#..#..#",
    "#.###.#",
    "###.###",
  ],
  back: [
    "...#...",
    "..#....",
    ".######",
    "..#....",
    "...#...",
  ],
} as const;

export type PixelIconName = keyof typeof ICONS;

// 每个图标预先拼成一条 path（065 r3：原来每格一个 <rect>，父组件逐帧重渲染时开销大）。
const PATHS = new Map<PixelIconName, { d: string; w: number; h: number }>();
function pathOf(name: PixelIconName) {
  let entry = PATHS.get(name);
  if (!entry) {
    const rows = ICONS[name];
    const d = rows.flatMap((row, y) => [...row].map((c, x) => (c === "#" ? `M${x} ${y}h1v1h-1z` : ""))).join("");
    entry = { d, w: rows[0]!.length, h: rows.length };
    PATHS.set(name, entry);
  }
  return entry;
}

export const PixelIcon = memo(function PixelIcon({ name, className = "h-3.5 w-3.5" }: { name: PixelIconName; className?: string }) {
  const { d, w, h } = pathOf(name);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`shrink-0 ${className}`} aria-hidden="true" shapeRendering="crispEdges" fill="currentColor">
      <path d={d} />
    </svg>
  );
});