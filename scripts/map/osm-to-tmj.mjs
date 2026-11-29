import { mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { encodePng } from "./png.mjs";

export const mapDir = new URL("../../assets/map/", import.meta.url);
export const width = 100, height = 75;
export const attribution = "© OpenStreetMap contributors (ODbL)";
export const terrain = [
  ["Grass", true, "#8fcf6b"], ["Path", true, "#e8d8a8"], ["Road", true, "#c9c2b2"],
  ["Plaza", true, "#ded6c4"], ["Building", false, "#b5655a"], ["Trees", false, "#3f8a4a"], ["Water", false, "#5aa7d9"],
];

export function project({ lat, lon }, center) {
  return { x: (lon - center.lon) * 111320 * Math.cos(center.lat * Math.PI / 180), y: (center.lat - lat) * 110540 };
}

function same(a, b) { return a.lat === b.lat && a.lon === b.lon; }

function rings(element, role) {
  if (element.type === "way") {
    const line = element.geometry;
    return role === "outer" && line?.length >= 4 && same(line[0], line.at(-1)) ? [line] : [];
  }
  const parts = element.members.filter(m => m.type === "way" && (m.role || "outer") === role)
    .map(m => m.geometry?.slice());
  if (parts.some(part => !part || part.length < 2)) throw new Error(`Incomplete geometry in relation ${element.id}`);
  const result = [];
  while (parts.length) {
    const ring = parts.pop();
    while (!same(ring[0], ring.at(-1))) {
      const end = ring.at(-1);
      const index = parts.findIndex(part => same(part[0], end) || same(part.at(-1), end));
      if (index < 0) throw new Error(`Unclosed ${role} in relation ${element.id}`);
      const [part] = parts.splice(index, 1);
      if (!same(part[0], end)) part.reverse();
      ring.push(...part.slice(1));
    }
    result.push(ring);
  }
  return result;
}

function auditorium(elements) {
  const hits = elements.filter(e => e.tags?.building !== undefined &&
    (e.tags.name === "大礼堂" || e.tags["name:zh"] === "大礼堂") && rings(e, "outer").length);
  if (hits.length !== 1) throw new Error("大礼堂命中数 " + hits.length + "，候选 " + JSON.stringify(hits.map(e => [e.type, e.id])));
  const element = hits[0];
  const points = rings(element, "outer").flatMap(ring => ring.slice(0, -1));
  const center = { lat: 0, lon: 0 };
  for (const p of points) { center.lat += p.lat; center.lon += p.lon; }
  center.lat /= points.length;
  center.lon /= points.length;
  return { element, center };
}

export function segmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function inside(p, loops) {
  let odd = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if (segmentDistance(p, a, b) < 1e-9) return true;
      if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) odd = !odd;
    }
  }
  return odd;
}

const roadWidths = new Map([
  ...["footway", "path", "steps", "cycleway"].map(key => [key, 3]),
  ...["pedestrian", "living_street", "service"].map(key => [key, 5]),
  ...["residential", "tertiary", "secondary", "unclassified"].map(key => [key, 7]),
]);

function feature(e, center) {
  if (e.type !== "way" && !(e.type === "relation" && e.tags?.type === "multipolygon")) return null;
  const t = e.tags ?? {};
  const asArea = e.type === "relation" || (e.geometry?.length >= 4 && same(e.geometry[0], e.geometry.at(-1)));
  const polygon = (rank, gid) => {
    const loops = [...rings(e, "outer"), ...rings(e, "inner")].map(loop => loop.map(p => project(p, center)));
    return { rank, gid, covers: p => inside(p, loops) };
  };
  const line = (rank, gid, meters) => {
    if (e.type !== "way" || !e.geometry) return null;
    const pts = e.geometry.map(p => project(p, center));
    return { rank, gid, covers: p => pts.some((b, i) => i > 0 && segmentDistance(p, pts[i - 1], b) <= meters / 2) };
  };
  if (asArea && t.building !== undefined) return polygon(1, 5);
  if (asArea && (t.natural === "water" || t.waterway === "riverbank" || t.water !== undefined)) return polygon(2, 7);
  if (["river", "stream", "canal"].includes(t.waterway)) return line(2, 7, 4);
  const plaza = asArea && (t.place === "square" || t["area:highway"] !== undefined || t.highway === "pedestrian" && t.area !== "no");
  if (roadWidths.has(t.highway) && e.type === "way" && !plaza && !(asArea && t.area === "yes")) {
    if ((t.tunnel && t.tunnel !== "no") || /^-/.test(t.layer ?? "")) return null;
    const tag = /^\s*(\d+(?:\.\d+)?)\s*(?:m)?\s*$/.exec(t.width ?? "");
    const meters = tag && +tag[1] > 0 ? +tag[1] : roadWidths.get(t.highway);
    const bridge = t.bridge && t.bridge !== "no";
    return line(bridge ? 1.5 : 3, meters >= 6 ? 3 : 2, meters);
  }
  if (plaza) return polygon(4, 4);
  if (t.natural === "tree_row") return line(5, 6, 3);
  if (asArea && (["wood", "scrub"].includes(t.natural) || t.landuse === "forest")) return polygon(5, 6);
  return null;
}

export function rasterize(elements, center) {
  const features = elements.map(e => feature(e, center)).filter(Boolean)
    .sort((a, b) => a.rank - b.rank || b.gid - a.gid);
  return Array.from({ length: width * height }, (_, i) => {
    const p = { x: -99 + 2 * (i % width), y: -74 + 2 * Math.floor(i / width) };
    return features.find(f => f.covers(p))?.gid ?? 1;
  });
}

export function circleFits(data, x, y, w, h) {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (dx * dx + dy * dy > 16) continue;
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= h || !terrain[data[yy * w + xx] - 1]?.[1]) return false;
    }
  }
  return true;
}

export function chooseSpawn(data, w = width, h = height, target = { x: 50, y: 37 }) {
  let best = null, bestDistance = Infinity;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = (x - target.x) ** 2 + (y - target.y) ** 2;
    if (d < bestDistance && circleFits(data, x, y, w, h)) { best = { x, y }; bestDistance = d; }
  }
  if (!best) throw new Error("没有可容纳半径 4 格圆盘的出生点");
  return best;
}

export const rgba = terrain.map(([, , hex]) => [...Buffer.from(hex.slice(1), "hex"), 255]);
const prop = (name, type, value) => ({ name, type, value });
const json = data => JSON.stringify(data, null, 2) + "\n";

async function generate() {
  const source = JSON.parse(await readFile(new URL("osm/m0-auditorium.osm.json", mapDir), "utf8"));
  const { center, element } = auditorium(source.elements);
  const snapshot = source.osm3s.timestamp_osm_base;
  if (!Number.isFinite(Date.parse(snapshot))) throw new Error("快照缺少有效的 OSM 时间");
  const version = "m0-auditorium-" + snapshot.slice(0, 10).replaceAll("-", "");
  const data = rasterize(source.elements, center);
  const spawn = chooseSpawn(data);
  const meta = { version, width, height, tileSize: 16, spawn, attribution, center, metersPerTile: 2, snapshot };
  const tmj = {
    type: "map", version: "1.10", tiledversion: "1.10.2", orientation: "orthogonal", renderorder: "right-down",
    width, height, tilewidth: 16, tileheight: 16, infinite: false, nextlayerid: 2, nextobjectid: 1,
    properties: [prop("version", "string", version), prop("metersPerTile", "int", 2), prop("spawnX", "int", spawn.x),
      prop("spawnY", "int", spawn.y), prop("attribution", "string", attribution)],
    layers: [{ id: 1, type: "tilelayer", name: "terrain", width, height, x: 0, y: 0, visible: true, opacity: 1, data }],
    tilesets: [{ firstgid: 1, name: "terrain", image: "terrain-tiles.png", imagewidth: 112, imageheight: 16,
      tilecount: 7, columns: 7, tilewidth: 16, tileheight: 16, spacing: 0, margin: 0,
      tiles: terrain.map(([name, walkable], id) => ({ id, properties: [prop("terrain", "string", name), prop("walkable", "bool", walkable)] })) }],
  };
  const pixels = Buffer.alloc(112 * 16 * 4);
  for (let i = 0; i < 112 * 16; i++) pixels.set(rgba[Math.floor((i % 112) / 16)], 4 * i);
  await writeFile(new URL("m0-auditorium.tmj", mapDir), json(tmj));
  await writeFile(new URL("terrain-tiles.png", mapDir), encodePng(112, 16, pixels));
  await writeFile(new URL("m0-auditorium.meta.json", mapDir), json(meta));
  console.log(`${element.type}/${element.id} center=${JSON.stringify(center)} spawn=${JSON.stringify(spawn)} snapshot=${snapshot}`);
}

async function download(endpoint, query) {
  const res = await fetch(endpoint, {
    method: "POST", headers: { Accept: "application/json", "User-Agent": "AgentHumanCommunity/0.1 (OSM map import; ticket 003)" },
    body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(65000),
  });
  const raw = Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.toString("utf8", 0, 300)}`);
  const parsed = JSON.parse(raw.toString("utf8"));
  if (parsed.remark || !Array.isArray(parsed.elements)) throw new Error(parsed.remark ?? "Incomplete Overpass response");
  return { parsed, raw };
}

async function fetchSnapshot() {
  const template = await readFile(new URL("osm/m0-auditorium.overpass.ql", mapDir), "utf8");
  const lookup = template.split("// SNAPSHOT")[0] + ".hall out geom;\n";
  const endpoints = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
  for (const [i, endpoint] of endpoints.entries()) {
    let location, snapshot;
    try { location = await download(endpoint, lookup); }
    catch (error) {
      console.error(endpoint, error.message, error.cause?.message ?? "");
      if (i === 0) continue;
      throw error;
    }
    console.log("lookup:", endpoint, JSON.stringify(location.parsed.elements.map(e => ({ type: e.type, id: e.id, name: e.tags?.name }))));
    const { center, element } = auditorium(location.parsed.elements);
    const dy = 125 / 110540, dx = 150 / (111320 * Math.cos(center.lat * Math.PI / 180));
    const bbox = [center.lat - dy, center.lon - dx, center.lat + dy, center.lon + dx].join(",");
    console.log(`${element.type}/${element.id} center=${JSON.stringify(center)} bbox=${bbox}`);
    const recordedBox = template.split("// SNAPSHOT")[1].match(/way\(([-\d.,]+)\);/)?.[1];
    if (!recordedBox) throw new Error("快照查询缺少 way 的取数范围");
    try { snapshot = await download(endpoint, template.replaceAll(recordedBox, bbox)); }
    catch (error) {
      console.error(endpoint, error.message, error.cause?.message ?? "");
      if (i === 0) continue;
      throw error;
    }
    const final = auditorium(snapshot.parsed.elements);
    if (final.element.id !== element.id || final.element.type !== element.type ||
        final.center.lat !== center.lat || final.center.lon !== center.lon) throw new Error("查询期间建筑发生变化，请重新取数");
    const destination = new URL("osm/m0-auditorium.osm.json", mapDir);
    const scratch = new URL("../../.scratch/codex/", import.meta.url);
    await mkdir(scratch, { recursive: true });
    const temporary = new URL(`map-snapshot-${process.pid}.tmp`, scratch);
    try {
      await writeFile(temporary, snapshot.raw);
      await rename(temporary, destination);
    } finally {
      await rm(temporary, { force: true });
    }
    console.log(endpoint, snapshot.parsed.osm3s.timestamp_osm_base, snapshot.parsed.elements.length, "elements");
    return;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv.length === 2) await generate();
    else if (process.argv.length === 3 && process.argv[2] === "--fetch") await fetchSnapshot();
    else throw new Error("Usage: node scripts/map/osm-to-tmj.mjs [--fetch]");
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
