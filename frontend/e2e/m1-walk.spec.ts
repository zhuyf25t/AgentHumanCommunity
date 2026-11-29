import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ServerFrameSchema, SelfStatusSchema, type GameRules, type Pos } from "../src/infrastructure/contract";
import type { LiveWorld } from "../src/shared/stores/liveWorldStore";
import type { TerrainGrid } from "../src/shared/map/tiledMap";

const launchOptions = {
  ignoreDefaultArgs: [
    "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
  ],
};
const viewport = { width: 1440, height: 900 };
test.use({ browserName: "chromium", viewport, launchOptions });

function evidence(info: TestInfo, name: string) {
  const dir = process.env.AHC_E2E_EVIDENCE_DIR;
  return dir ? join(dir, name) : info.outputPath(name);
}

function account() {
  const handle = "walk_" + randomBytes(5).toString("hex");
  return { handle, email: handle + "@example.invalid", password: randomUUID() };
}

function observeWorld(page: Page) {
  const statuses: Pos[] = [];
  let rules: GameRules | undefined;
  let corrections = 0;
  page.on("websocket", socket => {
    if (new URL(socket.url()).pathname !== "/ws") return;
    socket.on("framereceived", ({ payload }) => {
      const frame = ServerFrameSchema.parse(JSON.parse(payload.toString()));
      if (frame.kind === "Welcome") rules = frame.info.rules;
      if (frame.kind === "Status") statuses.push(frame.self.avatar.pos);
      if (frame.kind === "Correction") corrections++;
    });
  });
  return { statuses, rules: () => rules, corrections: () => corrections };
}

async function coords(page: Page): Promise<Pos> {
  const text = await page.getByTestId("minimap-coords").innerText();
  const match = /^\((\d+), (\d+)\)$/.exec(text);
  if (!match) throw new Error("小地图坐标无法读取：" + text);
  return { x: Number(match[1]), y: Number(match[2]) };
}

async function pressFor(page: Page, key: string, ms: number) {
  await page.keyboard.down(key);
  try { await new Promise(resolve => setTimeout(resolve, ms)); }
  finally { await page.keyboard.up(key); }
}

// Read the already-loaded Vite modules by their exact URL (including their version query).
// Sampling observes the same store as the renderer, and independently records the actual HUD text.
async function trackWalk(page: Page, key: "d" | "a", ms: number) {
  const trace = await page.evaluateHandle(async () => {
    function loaded(path: string) {
      const entry = performance.getEntriesByType("resource").filter(e => new URL(e.name).pathname === path).at(-1);
      if (!entry) throw new Error("页面未加载 " + path);
      return entry.name;
    }
    const { getLiveWorldSnap } = await import(loaded("/src/shared/stores/liveWorldStore.ts")) as { getLiveWorldSnap(): LiveWorld };
    const { parseTerrainGrid, terrainAt, walkableTerrain } = await import(loaded("/src/shared/map/tiledMap.ts")) as typeof import("../src/shared/map/tiledMap");
    const { mapText } = await import(loaded("/src/infrastructure/mapAsset.ts")) as { mapText: string };
    const parsed = parseTerrainGrid(mapText);
    if (parsed.kind !== "ok") throw new Error(parsed.reason);
    const grid: TerrainGrid = parsed.grid;
    const coords = document.querySelector('[data-testid="minimap-coords"]');
    if (getLiveWorldSnap().connection.kind !== "live" || !getLiveWorldSnap().self || !coords) {
      throw new Error("采样模块未连接到当前世界");
    }
    const start = performance.now();
    const samples: Array<{ t: number; x: number; y: number; hud: string; localTerrain: string; hudTerrain: string; walkable: boolean }> = [];
    let raf = 0;
    function sample() {
      const pos = getLiveWorldSnap().localPos;
      if (!pos) throw new Error("本地位置丢失");
      const hud = coords!.textContent ?? "";
      const match = /^\((\d+), (\d+)\)$/.exec(hud);
      const localTerrain = terrainAt(grid, { x: Math.floor(pos.x), y: Math.floor(pos.y) });
      const hudTerrain = match ? terrainAt(grid, { x: Number(match[1]), y: Number(match[2]) }) : null;
      samples.push({ t: performance.now() - start, x: pos.x, y: pos.y, hud,
        localTerrain: localTerrain ?? "未知", hudTerrain: hudTerrain ?? "未知",
        walkable: Boolean(localTerrain && walkableTerrain[localTerrain] && hudTerrain && walkableTerrain[hudTerrain]) });
      raf = requestAnimationFrame(sample);
    }
    sample();
    return { stop() {
      cancelAnimationFrame(raf);
      return { samples, wall: terrainAt(grid, { x: 56, y: 35 }), edge: terrainAt(grid, { x: 57, y: 35 }) };
    } };
  });
  try {
    await pressFor(page, key, ms);
    return await trace.evaluate(value => value.stop());
  } finally { await trace.dispose(); }
}

async function teleport(page: Page, x: number, y: number, expected?: number) {
  await page.getByTestId("minimap").getByRole("button").click();
  const map = page.getByTestId("big-map");
  await page.getByTestId("coord-x").fill(String(x));
  await page.getByTestId("coord-y").fill(String(y));
  await map.getByRole("button", { name: "定位" }).click();
  await expect(page.getByTestId("selected-label")).toContainText(`(${x}, ${y})`);
  if (expected !== undefined) await expect(page.getByTestId("teleport-cost")).toHaveText(`消耗 ${expected} MP`);
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === "/api/v1/world/teleport" && res.request().method() === "POST"),
    page.getByTestId("teleport-confirm").click(),
  ]);
  expect(response.status()).toBe(200);
  const self = SelfStatusSchema.parse(await response.json());
  expect(self.avatar.pos).toEqual({ x: x + 0.5, y: y + 0.5 });
  await expect(map).toBeHidden();
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${x}, ${y})`);
  return self;
}

async function enterSecondPlayer(context: BrowserContext) {
  const response = await context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: account(),
  });
  expect(response.status()).toBe(200);
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  return page;
}

test("A4 注册、连续行走、撞墙、穿越、标签页接管及双人视野", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const path = evidence(info, "r1-walk-metrics.txt");
  writeFileSync(path, "Chromium " + browser.version() + " headless 1440×900; real HTTP + WebSocket via Vite\n");
  function note(line: string) { console.log(line); appendFileSync(path, line + "\n"); }
  const shot = (tab: Page, name: string) => tab.screenshot({ path: evidence(info, "r1-" + name + ".png"), fullPage: true });
  await page.addInitScript(() => performance.setResourceTimingBufferSize(4096));
  const wire = observeWorld(page);
  const a = account();
  await page.goto("/register");
  await page.getByTestId("auth-email").fill(a.email);
  await page.getByTestId("auth-handle").fill(a.handle);
  await page.getByTestId("auth-password").fill(a.password);
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  await expect.poll(() => wire.statuses.length).toBeGreaterThan(0);
  await shot(page, "enter");

  const before = wire.statuses.length;
  const east = (await trackWalk(page, "d", 2_000)).samples;
  const walked = await coords(page);
  const backtrack = east.reduce((worst, s, i) => Math.max(worst, (east[i - 1]?.x ?? s.x) - s.x), 0);
  const steps = wire.statuses.length - before;
  note(`D 2s: ${east.length} animation-frame samples; server Status=${steps}, Correction=${wire.corrections()}; max reverse motion=${backtrack.toFixed(4)} tile; HUD=(${walked.x},${walked.y})`);
  function saveSamples(label: string, samples: typeof east) {
    appendFileSync(path, label + " elapsed_ms,local_x,local_y,HUD,local_terrain,HUD_terrain,walkable\n"
      + samples.map(s => [s.t.toFixed(1), s.x.toFixed(4), s.y.toFixed(4), s.hud, s.localTerrain, s.hudTerrain, s.walkable].join("\t")).join("\n") + "\n");
  }
  saveSamples("D", east);
  expect(east.length).toBeGreaterThan(10);
  expect(steps).toBeGreaterThan(3);
  expect(backtrack).toBeLessThan(1 / 48); // less than one rendered pixel
  expect(walked.x - 61).toBeGreaterThanOrEqual(3);
  expect(walked.x - 61).toBeLessThanOrEqual(6);
  expect(walked.y).toBe(35);
  await shot(page, "walking");
  const beforeReload = wire.statuses.length;
  await page.reload();
  await expect.poll(() => wire.statuses.length).toBeGreaterThan(beforeReload);
  const server = wire.statuses[beforeReload]!;
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${Math.floor(server.x)}, ${Math.floor(server.y)})`);
  expect(Math.abs(Math.floor(server.x) - walked.x)).toBeLessThanOrEqual(1);
  expect(Math.floor(server.y)).toBe(walked.y);
  note(`Reload: old HUD=(${walked.x},${walked.y}); first server Status=(${server.x},${server.y})`);

  const west = await trackWalk(page, "a", 6_000);
  saveSamples("A", west.samples);
  expect(west.wall).toBe("Building");
  expect(west.edge).toBe("Grass");
  expect(west.samples.every(s => s.walkable)).toBe(true);
  expect(await coords(page)).toEqual({ x: 57, y: 35 });
  const stopped = west.samples.at(-1)!;
  const edge = west.samples.filter(s => s.t > stopped.t - 500);
  expect(edge.length).toBeGreaterThan(2);
  expect(edge.every(s => Math.floor(s.x) === 57 && s.hud === "(57, 35)")).toBe(true);
  note(`A 6s: ${west.samples.length} samples, all walkable; final local x=${stopped.x}; west neighbor (56,35)=Building; held against edge for last 500ms`);
  await shot(page, "wall");

  const rules = wire.rules()!;
  const exactCost = Math.min(rules.teleportMaxCost,
    rules.teleportBaseCost + rules.teleportCostPerTile * Math.hypot(stopped.x - 51.5, stopped.y - 59.5));
  const mpBefore = Number((await page.getByTestId("mp-value").innerText()).split("/")[0]);
  const landed = await teleport(page, 51, 59, Math.ceil(exactCost));
  const mpAfter = Math.floor(landed.mp);
  await expect(page.getByTestId("mp-value")).toHaveText(`${mpAfter}/${rules.mpMax}`);
  expect(Math.abs((mpBefore - mpAfter) - Math.ceil(exactCost))).toBeLessThanOrEqual(1);
  note(`Teleport (51,59): calculated=${exactCost.toFixed(4)}, shown=${Math.ceil(exactCost)}, HUD MP=${mpBefore}→${mpAfter}, server MP=${landed.mp}`);
  await shot(page, "teleport");

  const second = await page.context().newPage();
  const secondWire = observeWorld(second);
  await second.goto("/");
  await expect(second.getByTestId("occupied-notice")).toContainText("已在另一个窗口游玩");
  await shot(second, "tab2-occupied");
  await second.getByTestId("take-over").click();
  await expect(page.getByTestId("occupied-notice")).toBeVisible();
  await expect(second.getByTestId("occupied-notice")).toBeHidden();
  await shot(page, "tab1-taken");
  await second.bringToFront();
  const xBefore = (await coords(second)).x;
  const statusesBefore = secondWire.statuses.length;
  await pressFor(second, "d", 1_000);
  expect((await coords(second)).x).toBeGreaterThan(xBefore);
  await expect.poll(() => secondWire.statuses.slice(statusesBefore).some(pos => Math.floor(pos.x) > xBefore)).toBe(true);

  // The plaza at y=59 is outside the spawn's 10-tile vertical sight range. Return near the new player.
  const aAtMeeting = await teleport(second, 64, 35);
  // Keep the second player's foreground surface independent of the two takeover tabs.
  const otherBrowser = await browser.browserType().launch(launchOptions);
  try {
    const otherContext = await otherBrowser.newContext({ baseURL, viewport });
    await otherContext.addInitScript(() => performance.setResourceTimingBufferSize(4096));
    const other = await enterSecondPlayer(otherContext);
    await other.bringToFront();
    await expect.poll(() => other.evaluate(() => document.visibilityState)).toBe("visible");
    for (const tab of [second, other]) await expect(tab.getByTestId("nearby-count")).toHaveText(/^附近 [1-9]\d* 人$/);
    const canvas = other.getByTestId("world-canvas");
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => {
      const observed = await other.evaluate(async id => {
        const entry = performance.getEntriesByType("resource")
          .filter(e => new URL(e.name).pathname === "/src/shared/stores/liveWorldStore.ts").at(-1);
        if (!entry) throw new Error("找不到当前页面加载的实时状态模块");
        const { getLiveWorldSnap } = await import(entry.name) as { getLiveWorldSnap(): LiveWorld };
        const state = getLiveWorldSnap();
        const peer = state.others.get(id);
        return { bServer: state.self?.avatar.pos, bLocal: state.localPos, aRoster: peer?.pos, aController: peer?.controller.kind };
      }, aAtMeeting.avatar.accountId);
      note("A teleport=" + JSON.stringify(aAtMeeting.avatar.pos) + "; B observation=" + JSON.stringify(observed));
      return observed;
    }, { timeout: 45_000, intervals: [300, 1000] }).toEqual({
      bServer: { x: 61.5, y: 35.5 }, bLocal: { x: 61.5, y: 35.5 },
      aRoster: aAtMeeting.avatar.pos, aController: "Human",
    });

    await other.bringToFront();
    const geometry = await canvas.evaluate(async el => {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const r = el.getBoundingClientRect();
      return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height };
    });
    note("B foreground, canvas CSS " + JSON.stringify(geometry));
    const png = await other.screenshot({ path: evidence(info, "r1-two-players.png"), fullPage: true, scale: "css", timeout: 15_000 });
    const pixels = await other.evaluate(async ({ data, box }) => {
      const img = new Image();
      img.src = "data:image/png;base64," + data;
      let timer = 0;
      try {
        await Promise.race([img.decode(), new Promise<never>((_, reject) => {
          timer = window.setTimeout(() => reject(new Error("整页 PNG 解码超时")), 10_000);
        })]);
      } finally { clearTimeout(timer); }
      const x = Math.floor(box.x + box.w / 2), y = Math.floor(box.y + box.h / 2);
      if (box.w < 290 || box.h < 1 || x < 0 || x + 144 >= img.naturalWidth || y < 0 || y >= img.naturalHeight) {
        throw new Error("画布的三个采样点超出截图范围");
      }
      const row = document.createElement("canvas");
      row.width = 145; row.height = 1;
      const ctx = row.getContext("2d")!;
      ctx.drawImage(img, x, y, 145, 1, 0, 0, 145, 1);
      const rgba = [0, 72, 144].map(dx => Array.from(ctx.getImageData(dx, 0, 1, 1).data));
      return { x, y, width: img.naturalWidth, height: img.naturalHeight, rgba };
    }, { data: png.toString("base64"), box: geometry });
    note("B PNG samples at canvas center + [0,72,144] CSS px: " + JSON.stringify(pixels));
    const orange = "242,140,40,255";
    expect(pixels.rgba.map(channels => channels.join() === orange)).toEqual([true, false, true]);
    note("A at (64,35), B at spawn (61,35); both nearby counts ≥1. Two separate human-orange squares sampled 144 CSS px apart.");
  } finally { await otherBrowser.close(); }
});
