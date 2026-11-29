import { mkdir, readFile, writeFile } from "node:fs/promises";
import { mapDir, terrain, rgba, width, height, circleFits, chooseSpawn } from "./osm-to-tmj.mjs";
import { encodePng } from "./png.mjs";

const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
const inBounds = (x, y) => x >= 0 && x < width && y >= 0 && y < height;

function flood(x, y, allowed, goal) {
  const queue = [y * width + x];
  const seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const xx = queue[i] % width, yy = Math.floor(queue[i] / width);
    if (goal?.(xx, yy)) return true;
    for (const [dx, dy] of directions) {
      const nx = xx + dx, ny = yy + dy, key = ny * width + nx;
      if (!inBounds(nx, ny) || seen.has(key) || !allowed(nx, ny)) continue;
      seen.add(key);
      queue.push(key);
    }
  }
  return goal ? false : seen.size;
}

function findIntersection(data) {
  const road = (x, y) => inBounds(x, y) && [2, 3].includes(data[y * width + x]);
  for (let i = 0; i < data.length; i++) {
    const x = i % width, y = Math.floor(i / width);
    if (!road(x, y)) continue;
    const neighbors = directions.filter(([dx, dy]) => road(x + dx, y + dy));
    if (neighbors.length < 3) continue;
    let arms = 0;
    for (const [dx, dy] of neighbors) {
      const advance = (xx, yy) => (xx - x) * dx + (yy - y) * dy;
      const extendsFive = flood(x + dx, y + dy, (xx, yy) => road(xx, yy) && advance(xx, yy) > 0,
        (xx, yy) => advance(xx, yy) >= 5);
      if (extendsFive && ++arms === 3) return { x, y };
    }
  }
  return null;
}

async function check() {
  const tmj = JSON.parse(await readFile(new URL("m0-auditorium.tmj", mapDir), "utf8"));
  const meta = JSON.parse(await readFile(new URL("m0-auditorium.meta.json", mapDir), "utf8"));
  const layer = tmj.layers.find(l => l.type === "tilelayer" && l.name === "terrain");
  const data = layer?.data;
  if (tmj.width !== width || tmj.height !== height || meta.width !== width || meta.height !== height ||
      data?.length !== width * height || !data.every(gid => Number.isInteger(gid) && gid >= 1 && gid <= 7)) {
    throw new Error("地图尺寸或 terrain 格数据无效");
  }
  const walkable = (x, y) => terrain[data[y * width + x] - 1][1];
  const counts = terrain.map((_, i) => data.filter(gid => gid === i + 1).length);
  for (const [i, n] of counts.entries()) console.log(`${terrain[i][0]} ${n} (${(100 * n / data.length).toFixed(2)}%)`);
  const open = counts.slice(0, 4).reduce((sum, n) => sum + n, 0);
  const obstacle = (data.length - open) / data.length;
  const junction = findIntersection(data);
  const { x, y } = meta.spawn;
  const validSpawn = Number.isInteger(x) && Number.isInteger(y) && inBounds(x, y) && circleFits(data, x, y, width, height);
  const nearest = validSpawn && chooseSpawn(data);
  const props = Object.fromEntries(tmj.properties.map(p => [p.name, p.value]));
  const spawnOK = nearest && nearest.x === x && nearest.y === y && props.spawnX === x && props.spawnY === y;
  const reachable = validSpawn ? flood(x, y, walkable) : 0;
  console.log("intersection", JSON.stringify(junction));
  console.log(`obstacles ${(obstacle * 100).toFixed(2)}% buildings=${counts[4]}`);
  console.log("spawn", JSON.stringify(meta.spawn), "radius=4 nearest=" + Boolean(spawnOK));
  console.log(`connected ${reachable}/${open} (${(100 * reachable / open).toFixed(2)}%)`);
  for (let row = 0; row < height; row++) {
    const chars = data.slice(row * width, (row + 1) * width).map(gid => gid === 7 ? "~" : terrain[gid - 1][1] ? "." : "#");
    if (junction?.y === row) chars[junction.x] = "+";
    if (y === row && x >= 0 && x < width) chars[x] = "@";
    console.log(chars.join(""));
  }

  const scale = 4, w = width * scale, h = height * scale;
  const pixels = Buffer.alloc(w * h * 4);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const gid = data[Math.floor(py / scale) * width + Math.floor(px / scale)];
    const radius = Math.hypot(px + 0.5 - (x + 0.5) * scale, py + 0.5 - (y + 0.5) * scale);
    const outline = Math.abs(radius - 4 * scale) <= 0.55;
    pixels.set(outline ? [255, 255, 255, 255] : rgba[gid - 1], 4 * (py * w + px));
  }
  const dir = new URL("../../collab/reports/attachments/003/", import.meta.url);
  await mkdir(dir, { recursive: true });
  await writeFile(new URL("r2-map-preview.png", dir), encodePng(w, h, pixels));
  if (!junction || !counts[4] || obstacle < 0.05 || obstacle > 0.7 || !spawnOK || !open || reachable / open < 0.8) {
    throw new Error("地图未通过 003 A5");
  }
}

try { await check(); } catch (error) { console.error(error.message); process.exitCode = 1; }
