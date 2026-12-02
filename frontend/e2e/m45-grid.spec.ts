import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ActorSchema, ServerFrameSchema, type ServerFrame, type Tile } from "../src/infrastructure/contract";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";
import { visibleTiles } from "../src/shared/map/vision";
import type { LiveWorld } from "../src/shared/stores/liveWorldStore";

test.setTimeout(120_000);

const parsed = parseTerrainGrid(readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));
if (parsed.kind !== "ok") throw new Error(parsed.reason);
const grid = parsed.grid;
const key = (t: Tile) => t.x + "," + t.y;
const walkable = (t: Tile) => { const terrain = terrainAt(grid, t); return terrain && walkableTerrain[terrain]; };
const pathFor = (info: TestInfo, name: string) => process.env.AHC_E2E_EVIDENCE_DIR
  ? join(process.env.AHC_E2E_EVIDENCE_DIR, "r2-" + name) : info.outputPath("r2-" + name);

async function player(context: BrowserContext) {
  const handle = "grid_" + randomBytes(5).toString("hex");
  const reg = await context.request.post("/api/v1/identity/register", { headers: { "X-AHC-CSRF": "1" },
    data: { handle, email: handle + "@example.invalid", password: randomUUID() } });
  expect(reg.status()).toBe(200);
  const id = ActorSchema.parse(await reg.json()).account.id;
  const page = await context.newPage();
  const frames: { at: number; frame: ServerFrame }[] = [];
  page.on("websocket", ws => {
    if (new URL(ws.url()).pathname !== "/ws") return;
    ws.on("framereceived", ({ payload }) => {
    frames.push({ at: Date.now(), frame: ServerFrameSchema.parse(JSON.parse(payload.toString())) });
    });
  });
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  return { id, page, frames };
}

async function teleport(page: Page, to: Tile) {
  const reply = await page.context().request.post("/api/v1/world/teleport", {
    headers: { "X-AHC-CSRF": "1" }, data: { target: to },
  });
  expect(reply.status()).toBe(200);
  expect((await reply.json()).avatar.tile).toEqual(to);
  // Reconnect so this out-of-band fixture teleport also initializes the Pilot's camera.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 15000 });
  await expect(page.getByTestId("minimap-coords")).toHaveText("(" + to.x + ", " + to.y + ")");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
}

async function screenPoint(page: Page, dx: number, dy: number) {
  const box = await page.getByTestId("world-canvas").boundingBox();
  if (!box) throw new Error("missing world canvas");
  const scale = Math.min(box.width / 25, box.height / 15);
  return { x: box.x + box.width / 2 + dx * scale, y: box.y + box.height / 2 + dy * scale };
}

test("A4 clear six-tile sightline and Gone behind a building", async ({ browser, context, baseURL }, info) => {
  const peer = await browser.newContext({ baseURL });
  try {
    const a = await player(context), b = await player(peer);
    const moves = [{ dx: 1, dy: 0, key: "d" }, { dx: -1, dy: 0, key: "a" },
      { dx: 0, dy: 1, key: "s" }, { dx: 0, dy: -1, key: "w" }];
    let scene: { a: Tile; b: Tile; key: string; hidden: Tile } | undefined;
    for (let y = 25; y <= 43 && !scene; y++) for (let x = 40; x <= 65 && !scene; x++) {
      const viewer = { x, y };
      if (!walkable(viewer)) continue;
      const visible = visibleTiles(grid, viewer, 10);
      for (const d of moves) {
        const other = { x: x + 6 * d.dx, y: y + 6 * d.dy };
        if (!walkable(other) || !visible.has(key(other))) continue;
        for (const turn of moves) {
          const hidden = { x: other.x + turn.dx, y: other.y + turn.dy };
          if (walkable(hidden) && !visible.has(key(hidden))) { scene = { a: viewer, b: other, key: turn.key, hidden }; break; }
        }
        if (scene) break;
      }
    }
    if (!scene) throw new Error("map has no qualifying six-tile building corner");
    await teleport(a.page, scene.a);
    await teleport(b.page, scene.b);
    const peerAvatar = (p: Page, id: string) => p.locator('[data-testid="visible-avatar"][data-account="' + id + '"]');
    await expect(peerAvatar(a.page, b.id)).toHaveCount(1);
    await expect(peerAvatar(b.page, a.id)).toHaveCount(1);
    await a.page.screenshot({ path: pathFor(info, "vision-open.png") });
    const cursor = a.frames.length;
    await b.page.keyboard.press(scene.key);
    await expect(b.page.getByTestId("minimap-coords")).toHaveText("(" + scene.hidden.x + ", " + scene.hidden.y + ")");
    await expect.poll(() => a.frames.slice(cursor).some(({ frame }) => frame.kind === "Gone" && frame.account === b.id)).toBe(true);
    await expect(peerAvatar(a.page, b.id)).toHaveCount(0);
    await a.page.screenshot({ path: pathFor(info, "vision-wall.png") });
    writeFileSync(pathFor(info, "vision.json"), JSON.stringify(scene));
  } finally { await peer.close(); }
});

test("A5 two seconds of held D advance eight tiles without correction", async ({ context }, info) => {
  const { page, frames } = await player(context);
  const start = { x: 58, y: 30 };
  await teleport(page, start);
  const diagnostics = await page.evaluateHandle(async () => {
    const module = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname === "/src/shared/stores/liveWorldStore.ts");
    if (!module) throw new Error("live store unavailable");
    const { getLiveWorldSnap } = await import(module.name) as { getLiveWorldSnap(): LiveWorld };
    const samples: { at: number; x: number }[] = [];
    const keys: { kind: string; at: number }[] = [];
    const record = (event: KeyboardEvent) => { if (event.key === "d") keys.push({ kind: event.type, at: performance.now() }); };
    window.addEventListener("keydown", record);
    window.addEventListener("keyup", record);
    let frame = requestAnimationFrame(function sample(at) {
      const pos = getLiveWorldSnap().localPos;
      if (pos) samples.push({ at, x: pos.x });
      frame = requestAnimationFrame(sample);
    });
    return { stop() {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", record);
      window.removeEventListener("keyup", record);
      return { samples, keys, visibility: document.visibilityState };
    } };
  });
  const before = frames.length, down = Date.now();
  await page.keyboard.down("d");
  try { await new Promise(resolve => setTimeout(resolve, 1970)); } finally { await page.keyboard.up("d"); }
  const up = Date.now();
  await page.waitForTimeout(600);
  const render = await diagnostics.evaluate(trace => trace.stop());
  await diagnostics.dispose();
  writeFileSync(pathFor(info, "hold-walk.json"), JSON.stringify({ down, up, render, acknowledgements: frames.slice(before) }));
  expect(render.keys.map(k => k.kind)).toEqual(["keydown", "keyup"]);
  const heldMs = render.keys[1]!.at - render.keys[0]!.at;
  expect(heldMs).toBeGreaterThanOrEqual(1850);
  expect(heldMs).toBeLessThanOrEqual(2150);
  const positions = render.samples.map(s => s.x);
  expect(positions.some(x => Math.abs(x - 0.5 - Math.round(x - 0.5)) > 0.05)).toBe(true);
  expect(positions.every((x, i) => !i || x >= positions[i-1]! - 0.001)).toBe(true);
  const movement = frames.slice(before).filter(({ frame }) => frame.kind === "Status" || frame.kind === "Correction");
  expect(movement.every(({ frame }) => frame.kind !== "Correction")).toBe(true);
  const xs = movement.flatMap(({ frame }) => frame.kind === "Status" ? [frame.self.avatar.tile.x] : []);
  const end = xs.at(-1)!;
  expect(end - start.x).toBeGreaterThanOrEqual(7);
  expect(end - start.x).toBeLessThanOrEqual(9);
  expect([...new Set(xs)]).toEqual(Array.from({ length: end - start.x + 1 }, (_, i) => start.x + i));
  await expect(page.getByTestId("minimap-coords")).toHaveText("(" + end + ", 30)");
  expect(positions.at(-1)).toBe(end + 0.5);
  await page.screenshot({ path: pathFor(info, "hold-walk.png") });

});

test("A6 visible twelve-step click starts in 200 ms, arrives, and W interrupts the return", async ({ context }, info) => {
  const { page, frames } = await player(context);
  const start = { x: 60, y: 28 }, target = { x: 68, y: 32 };
  await teleport(page, start);
  const point = await screenPoint(page, 8, 4);
  const motion = await page.evaluateHandle(async () => {
    const path = performance.getEntriesByType("resource").find(e => new URL(e.name).pathname === "/src/shared/stores/liveWorldStore.ts");
    if (!path) throw new Error("live store module unavailable");
    const { getLiveWorldSnap } = await import(path.name) as { getLiveWorldSnap(): LiveWorld };
    const startPos = getLiveWorldSnap().localPos!;
    const result = new Promise<number>((resolve, reject) => {
      document.addEventListener("click", () => {
        const at = performance.now();
        function sample() {
          const now = performance.now(), pos = getLiveWorldSnap().localPos!;
          if (Math.hypot(pos.x - startPos.x, pos.y - startPos.y) > 0.01) resolve(now - at);
          else if (now - at > 1500) reject(new Error("no motion after click"));
          else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, { once: true, capture: true });
    });
    return { result };
  });
  const [response, delay] = await Promise.all([page.waitForResponse(r => r.url().endsWith("/world/move-to")),
    motion.evaluate(m => m.result), page.mouse.click(point.x, point.y)]);
  await motion.dispose();
  expect(response.status()).toBe(200);
  const ticket = await response.json();
  expect(ticket.steps).toBeGreaterThanOrEqual(12);
  expect(delay).toBeLessThanOrEqual(200);
  await expect(page.getByTestId("minimap-coords")).toHaveText("(68, 32)", { timeout: 6000 });
  await page.screenshot({ path: pathFor(info, "click-route.png") });
  const back = await screenPoint(page, -8, -4);
  const cursor = frames.length;
  await page.mouse.click(back.x, back.y);
  await expect.poll(() => frames.slice(cursor).some(({ frame }) => frame.kind === "Status" && frame.self.route)).toBe(true);
  await page.keyboard.press("w");
  await expect.poll(() => frames.slice(cursor).some(({ frame }) => frame.kind === "Status" && !frame.self.route &&
    key(frame.self.avatar.tile) !== key(target) && key(frame.self.avatar.tile) !== key(start))).toBe(true);
  writeFileSync(pathFor(info, "click-route.json"), JSON.stringify({ start, target, delay, ticket, returnFrames: frames.slice(cursor) }));
});

test("A7 fog click flashes locally and leaves the authoritative tile unchanged", async ({ context }, info) => {
  const { page, frames } = await player(context);
  await teleport(page, { x: 60, y: 39 });
  let moves = 0, dialogs = 0;
  page.on("request", r => { if (r.url().endsWith("/world/move-to")) moves++; });
  page.on("dialog", async dialog => { dialogs++; await dialog.dismiss(); });
  const cursor = frames.length, point = await screenPoint(page, -7, 1);
  await page.mouse.click(point.x, point.y);
  await page.screenshot({ path: pathFor(info, "fog-rejected.png") });
  await expect(page.getByTestId("minimap-coords")).toHaveText("(60, 39)");
  expect(moves).toBe(0); expect(dialogs).toBe(0);
  expect(frames.slice(cursor).every(({ frame }) => frame.kind !== "Status" || key(frame.self.avatar.tile) === "60,39")).toBe(true);
});

for (const [width, height] of [[1366, 768], [2560, 1440]] as const) {
  test("A8 " + width + "x" + height + " viewport and wheel isolation", async ({ context }, info) => {
    const { page } = await player(context);
    await page.setViewportSize({ width, height });
    const scroll = () => page.evaluate(() => ({
      x: window.scrollX, y: window.scrollY, w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight,
    }));
    expect(await scroll()).toEqual({ x: 0, y: 0, w: width, h: height });
    const canvas = await page.getByTestId("world-canvas").boundingBox();
    if (!canvas) throw new Error("canvas not ready");
    // The prototype fits the full 25 × 15 view at one uniform scale; widescreen adds fogged edges.
    const tilePx = Math.min(width / 25, height / 15);
    const columns = canvas.width / tilePx;
    const rows = canvas.height / tilePx;
    expect(canvas.width).toBeCloseTo(width, 0);
    expect(canvas.height).toBeCloseTo(height, 0);
    expect(columns).toBeGreaterThanOrEqual(25 - 0.05);
    expect(rows).toBeGreaterThanOrEqual(15 - 0.05);
    expect(Math.min(Math.abs(columns - 25), Math.abs(rows - 15))).toBeLessThan(0.05);
    await page.screenshot({ path: pathFor(info, "viewport-" + width + ".png") });
    await page.keyboard.press("m");
    const viewport = page.getByTestId("big-map-viewport"), surface = page.getByTestId("big-map-surface");
    const before = await surface.evaluate(el => el.getBoundingClientRect().width);
    await viewport.hover();
    await page.mouse.wheel(0, -160);
    await expect.poll(() => surface.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(before);
    expect(await scroll()).toEqual({ x: 0, y: 0, w: width, h: height });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("big-map")).toBeHidden();
  });
}
