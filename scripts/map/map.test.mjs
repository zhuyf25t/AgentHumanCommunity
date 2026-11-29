import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { chooseSpawn, inside, project, rasterize, segmentDistance } from "./osm-to-tmj.mjs";
import { encodePng } from "./png.mjs";

test("local projection at origin and one degree east/south at latitude 60", () => {
  const center = { lat: 60, lon: 10 };
  assert.deepEqual(project(center, center), { x: 0, y: 0 });
  const p = project({ lat: 59, lon: 11 }, center);
  assert.ok(Math.abs(p.x - 55660) < 1e-7);
  assert.equal(p.y, 110540);
});

const square = (lo, hi) => [[lo, lo], [hi, lo], [hi, hi], [lo, hi], [lo, lo]].map(([x, y]) => ({ x, y }));
test("even-odd polygon leaves inner ring empty", () => {
  const rings = [square(-5, 5), square(-1, 1)];
  assert.equal(inside({ x: 3, y: 0 }, rings), true);
  assert.equal(inside({ x: 0, y: 0 }, rings), false);
  assert.equal(inside({ x: 7, y: 0 }, rings), false);
});

const center = { lat: 0, lon: 0 };
const geo = ({ x, y }) => ({ lon: x / 111320, lat: -y / 110540 });
const cell = (data, x, y) => data[(y + 74) / 2 * 100 + (x + 99) / 2];

test("width includes the boundary at half width, with round line ends", () => {
  const a = { x: -4, y: 0 }, b = { x: 4, y: 0 };
  assert.equal(segmentDistance({ x: 0, y: 2 }, a, b), 2);
  assert.equal(segmentDistance({ x: 7, y: 4 }, a, b), 5);
  const grid = rasterize([{ type: "way", geometry: [a, b].map(geo), tags: { highway: "path", width: "4" } }], center);
  assert.equal(cell(grid, 1, 2), 2);
  assert.equal(cell(grid, 1, 4), 1);
});

test("footway crossing a wood wins in either input order", () => {
  const wood = { type: "way", tags: { natural: "wood" }, geometry: square(-8, 8).map(geo) };
  const path = { type: "way", tags: { highway: "footway" }, geometry: [{ x: -8, y: 0 }, { x: 8, y: 0 }].map(geo) };
  for (const features of [[wood, path], [path, wood]]) {
    const grid = rasterize(features, center);
    assert.equal(cell(grid, 1, 0), 2);
    assert.equal(cell(grid, 1, 4), 6);
  }
});

test("a bridge road wins over water while tunnel roads do not alter it", () => {
  const water = { type: "way", tags: { natural: "water" }, geometry: square(-8, 8).map(geo) };
  const road = geometry => ({ type: "way", tags: { highway: "footway", bridge: "yes" }, geometry });
  const line = [{ x: -8, y: 0 }, { x: 8, y: 0 }].map(geo);
  assert.equal(cell(rasterize([water, road(line)], center), 1, 0), 2);
  const tunnel = { type: "way", tags: { highway: "footway", tunnel: "yes" }, geometry: line };
  assert.equal(cell(rasterize([water, tunnel], center), 1, 0), 7);
});

test("multipolygon joins reversed member ways and retains a courtyard", () => {
  const outer = square(-9, 9).map(geo);
  const building = { type: "relation", id: 1, tags: { type: "multipolygon", building: "yes" }, members: [
    { type: "way", role: "outer", geometry: outer.slice(0, 3) },
    { type: "way", role: "outer", geometry: outer.slice(2).reverse() },
    { type: "way", role: "inner", geometry: square(-2, 2).map(geo) },
  ] };
  const grid = rasterize([building], center);
  assert.equal(cell(grid, 1, 0), 1);
  assert.equal(cell(grid, 5, 0), 5);
});

test("spawn ties choose smaller y, then smaller x", () => {
  const grid = Array(18 * 18).fill(1);
  assert.deepEqual(chooseSpawn(grid, 18, 18, { x: 8.5, y: 8.5 }), { x: 8, y: 8 });
  grid[8 * 18 + 8] = 5;
  assert.deepEqual(chooseSpawn(grid, 18, 18, { x: 8, y: 8 }), { x: 7, y: 4 });
});

test("PNG IDAT inflates to the original RGBA rows", () => {
  const pixels = Uint8Array.from({ length: 16 }, (_, i) => i * 15);
  const png = encodePng(2, 2, pixels);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 2);
  assert.equal(png.readUInt32BE(20), 2);
  const compressed = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString("ascii", at + 4, at + 8) === "IDAT") compressed.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  assert.deepEqual([...inflateSync(Buffer.concat(compressed))], [0, ...pixels.slice(0, 8), 0, ...pixels.slice(8)]);
});
