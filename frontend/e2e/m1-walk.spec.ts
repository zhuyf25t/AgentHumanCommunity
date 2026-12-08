import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ServerFrameSchema, SelfStatusSchema, type GameRules, type Tile } from "../src/infrastructure/contract";
import type { LiveWorld } from "../src/shared/stores/liveWorldStore";
import type { TerrainGrid } from "../src/shared/map/tiledMap";
import { readWorldPixels, scholarSamples, terrainSample } from "./helpers/m1-world-pixels";

const launchOptions = {
  channel: "chromium",
  headless: true,
  ignoreDefaultArgs: [
    "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
  ],
};
const viewport = { width: 1440, height: 900 };
test.use({
  browserName: "chromium", viewport, launchOptions,
  trace: { mode: "retain-on-failure", snapshots: { dom: true }, screenshots: false },
});

function evidence(info: TestInfo, name: string) {
  const dir = process.env.AHC_E2E_EVIDENCE_DIR;
  return dir ? join(dir, name) : info.outputPath(name);
}

function stageJournal(info: TestInfo) {
  const file = evidence(info, "r1-walk-stages.txt");
  const start = performance.now();
  let stageStart = start;
  let stage = "进入";
  let last = "测试已启动";
  function record(event: string) {
    const now = performance.now();
    appendFileSync(file, [new Date().toISOString(), (now - start).toFixed(1), stage, event,
      (now - stageStart).toFixed(1), last].join("\t") + "\n");
  }
  appendFileSync(file, "UTC\ttest_ms\tstage\tevent\tstage_ms\tlast_completed_action\n");
  record("BEGIN");
  return {
    next(name: string) {
      record("END");
      stage = name;
      stageStart = performance.now();
      record("BEGIN");
    },
    ok(action: string) {
      last = action;
      record("OK");
    },
    finish(status: string) { record(status === "passed" ? "END" : status); },
  };
}

const journals = new WeakMap<TestInfo, ReturnType<typeof stageJournal>>();
test.afterEach(({}, info) => { journals.get(info)?.finish(info.status ?? "interrupted"); });

function account() {
  const handle = "walk_" + randomBytes(5).toString("hex");
  return { handle, email: handle + "@example.invalid", password: randomUUID() };
}

function observeWorld(page: Page) {
  const statuses: Tile[] = [];
  let rules: GameRules | undefined;
  let corrections = 0;
  page.on("websocket", socket => {
    if (new URL(socket.url()).pathname !== "/ws") return;
    socket.on("framereceived", ({ payload }) => {
      const frame = ServerFrameSchema.parse(JSON.parse(payload.toString()));
      if (frame.kind === "Welcome") rules = frame.info.rules;
      if (frame.kind === "Status") statuses.push(frame.self.avatar.tile);
      if (frame.kind === "Correction") corrections++;
    });
  });
  return { statuses, rules: () => rules, corrections: () => corrections };
}

async function coords(page: Page): Promise<Tile> {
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

async function teleport(page: Page, x: number, y: number, ok: (action: string) => void, expected?: number) {
  await page.getByTestId("minimap").getByRole("button").click();
  ok("打开大地图按钮已点击");
  const map = page.getByTestId("big-map");
  await page.getByTestId("coord-x").fill(String(x));
  ok("X 坐标已填写");
  await page.getByTestId("coord-y").fill(String(y));
  ok("Y 坐标已填写");
  await map.getByRole("button", { name: "定位" }).click();
  ok("定位按钮已点击");
  await expect(page.getByTestId("selected-label")).toContainText(`(${x}, ${y})`);
  ok("选中落点已核对");
  if (expected !== undefined) {
    await expect(page.getByTestId("teleport-cost")).toHaveText(new RegExp(`^消耗 ${expected} MP · 现有 \\d+$`));
    ok("穿越消耗预览已核对");
  }
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === "/api/v1/world/teleport" && res.request().method() === "POST")
      .then(res => { ok("收到 POST 穿越响应"); return res; }),
    page.getByTestId("teleport-confirm").click().then(() => ok("穿越确认按钮已点击")),
  ]);
  expect(response.status()).toBe(200);
  const self = SelfStatusSchema.parse(await response.json());
  ok("穿越响应 HTTP 200、结构已核对");
  expect(self.avatar.tile).toEqual({ x, y });
  ok("服务端穿越落点已核对");
  await expect(map).toBeHidden();
  ok("大地图已收起");
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${x}, ${y})`);
  ok("HUD 穿越落点已核对");
  return self;
}

async function enterSecondPlayer(context: BrowserContext, ok: (action: string) => void) {
  const response = await context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: account(),
  });
  expect(response.status()).toBe(200);
  ok("玩家 B 已注册");
  const page = await context.newPage();
  ok("玩家 B 页面已创建");
  await page.goto("/");
  ok("玩家 B 世界页面已导航");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  ok("玩家 B 已连接");
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  return page;
}

async function observePeer(page: Page, accountId: string) {
  return page.evaluate(async id => {
    const entry = performance.getEntriesByType("resource")
      .filter(e => new URL(e.name).pathname === "/src/shared/stores/liveWorldStore.ts").at(-1);
    if (!entry) throw new Error("找不到当前页面加载的实时状态模块");
    const { getLiveWorldSnap } = await import(entry.name) as { getLiveWorldSnap(): LiveWorld };
    const state = getLiveWorldSnap();
    const peer = state.others.get(id);
    return { server: state.self?.avatar.tile, local: state.localPos, peer: peer?.tile, controller: peer?.controller.kind,
      selfFacing: state.self?.avatar.facing, peerFacing: peer?.facing };
  }, accountId);
}

test("A4 注册、连续行走、撞墙、穿越、标签页接管及双人视野", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const stages = stageJournal(info);
  journals.set(info, stages);
  const path = evidence(info, "r1-walk-metrics.txt");
  writeFileSync(path, "Chromium " + browser.version() + " headless 1440×900; real HTTP + WebSocket via Vite\n");
  function note(line: string) { console.log(line); appendFileSync(path, line + "\n"); }
  const shot = (tab: Page, name: string) => tab.screenshot({ path: evidence(info, "r1-" + name + ".png"), fullPage: true });
  await page.addInitScript(() => performance.setResourceTimingBufferSize(4096));
  const wire = observeWorld(page);
  const a = account();
  await page.goto("/register");
  stages.ok("注册页面已导航");
  await page.getByTestId("auth-email").fill(a.email);
  stages.ok("邮箱已填写");
  await page.getByTestId("auth-handle").fill(a.handle);
  stages.ok("handle 已填写");
  await page.getByTestId("auth-password").fill(a.password);
  stages.ok("密码已填写");
  await page.getByTestId("auth-submit").click();
  stages.ok("注册表单已提交");
  // m1-walk 常在 fresh-world 重启后第一个跑：JVM 和 Vite 都是冷的，首连可能超过 5 秒（同 m3-acceptance）。
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 30_000 });
  stages.ok("玩家 A 已连接");
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  stages.ok("玩家 A 世界画布已显示");
  await expect.poll(() => wire.statuses.length).toBeGreaterThan(0);
  stages.ok("玩家 A 已收到首个 Status");
  await shot(page, "enter");
  stages.ok("进入截图已写入");

  stages.next("东行");
  const before = wire.statuses.length;
  const east = (await trackWalk(page, "d", 2_000)).samples;
  stages.ok("向东按键及逐帧采样已完成");
  const walked = await coords(page);
  stages.ok("东行 HUD 坐标已读取");
  const backtrack = east.reduce((worst, s, i) => Math.max(worst, (east[i - 1]?.x ?? s.x) - s.x), 0);
  const steps = wire.statuses.length - before;
  note(`D 2s: ${east.length} animation-frame samples; server Status=${steps}, Correction=${wire.corrections()}; max reverse motion=${backtrack.toFixed(4)} tile; HUD=(${walked.x},${walked.y})`);
  function saveSamples(label: string, samples: typeof east) {
    appendFileSync(path, label + " elapsed_ms,local_x,local_y,HUD,local_terrain,HUD_terrain,walkable\n"
      + samples.map(s => [s.t.toFixed(1), s.x.toFixed(4), s.y.toFixed(4), s.hud, s.localTerrain, s.hudTerrain, s.walkable].join("\t")).join("\n") + "\n");
  }
  saveSamples("D", east);
  stages.ok("东行采样已写入");
  expect(east.length).toBeGreaterThan(10);
  expect(steps).toBeGreaterThan(3);
  expect(backtrack).toBeLessThan(1 / 48); // less than one rendered pixel
  expect(walked.x - 61).toBeGreaterThanOrEqual(7);
  expect(walked.x - 61).toBeLessThanOrEqual(9);
  expect(walked.y).toBe(35);
  await shot(page, "walking");
  stages.ok("东行断言通过、截图已写入");
  stages.next("刷新");
  const beforeReload = wire.statuses.length;
  await page.reload();
  stages.ok("页面已刷新");
  await expect.poll(() => wire.statuses.length).toBeGreaterThan(beforeReload);
  stages.ok("刷新后已收到新 Status");
  const server = wire.statuses[beforeReload]!;
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${Math.floor(server.x)}, ${Math.floor(server.y)})`);
  expect(Math.abs(Math.floor(server.x) - walked.x)).toBeLessThanOrEqual(1);
  expect(Math.floor(server.y)).toBe(walked.y);
  stages.ok("刷新后服务端与 HUD 坐标已核对");
  note(`Reload: old HUD=(${walked.x},${walked.y}); first server Status=(${server.x},${server.y})`);

  stages.next("撞墙");
  const west = await trackWalk(page, "a", 6_000);
  stages.ok("向西按键及逐帧采样已完成");
  saveSamples("A", west.samples);
  stages.ok("撞墙采样已写入");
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
  stages.ok("撞墙断言通过、截图已写入");

  stages.next("第一次穿越");
  const rules = wire.rules()!;
  const exactCost = Math.min(rules.teleportMaxCost,
    rules.teleportBaseCost + rules.teleportCostPerTile * Math.hypot(stopped.x - 51.5, stopped.y - 59.5));
  const mpBefore = Number((await page.getByTestId("mp-value").innerText()).split("/")[0]);
  stages.ok("穿越前 MP 已读取");
  const landed = await teleport(page, 51, 59, stages.ok, Math.ceil(exactCost));
  const mpAfter = Math.floor(landed.mp), landedAt = Date.now();
  // MP 按 mpRegenPerSec 持续回复：HUD 读到时可能已经回了一两点，按经过的时间放宽上界（原先要求恰好等于时偶发失败）。
  await expect.poll(async () => {
    const [hud, max] = (await page.getByTestId("mp-value").innerText()).split("/").map(Number);
    const slack = Math.ceil((Date.now() - landedAt) / 1000 * rules.mpRegenPerSec) + 1;
    return max === rules.mpMax && hud! >= mpAfter && hud! <= Math.min(rules.mpMax, mpAfter + slack);
  }, { intervals: [25, 50, 100] }).toBe(true);
  expect(Math.abs((mpBefore - mpAfter) - Math.ceil(exactCost))).toBeLessThanOrEqual(1);
  note(`Teleport (51,59): calculated=${exactCost.toFixed(4)}, shown=${Math.ceil(exactCost)}, HUD MP=${mpBefore}→${mpAfter}, server MP=${landed.mp}`);
  await shot(page, "teleport");
  stages.ok("穿越扣费已核对、截图已写入");

  stages.next("接管");
  const second = await page.context().newPage();
  stages.ok("接管标签页已创建");
  const secondWire = observeWorld(second);
  await second.bringToFront();
  await second.goto("/");
  stages.ok("接管标签页已导航");
  await expect(second.getByTestId("occupied-notice")).toContainText("已在另一个窗口游玩");
  await shot(second, "tab2-occupied");
  stages.ok("占用提示已核对、截图已写入");
  await second.getByTestId("take-over").click();
  stages.ok("接管按钮已点击");
  await expect(second.getByTestId("occupied-notice")).toBeHidden();
  stages.ok("接管标签页占用提示已消失");
  await page.bringToFront();
  stages.ok("原标签页已置前");
  await expect(page.getByTestId("occupied-notice")).toBeVisible();
  stages.ok("原标签页已显示占用提示");
  await shot(page, "tab1-taken");
  stages.ok("原标签页接管截图已写入");
  // Both roles were verified while both sockets were open. Closing Occupied leaves Pilot in control.
  await page.close();
  stages.ok("已关闭原占用标签页");
  stages.next("接管后移动");
  await second.bringToFront();
  stages.ok("接管标签页已置前");
  const xBefore = (await coords(second)).x;
  stages.ok("接管后移动起点已读取");
  const statusesBefore = secondWire.statuses.length;
  await pressFor(second, "d", 1_000);
  stages.ok("接管后前进按键已松开");
  expect((await coords(second)).x).toBeGreaterThan(xBefore);
  stages.ok("接管后 HUD 位移已核对");
  await expect.poll(() => secondWire.statuses.slice(statusesBefore).some(pos => Math.floor(pos.x) > xBefore)).toBe(true);
  stages.ok("接管后服务端位移已核对");

  stages.next("第二次穿越");
  // The plaza at y=59 is outside the spawn's 10-tile vertical sight range. Return near the new player.
  const aAtMeeting = await teleport(second, 64, 35, stages.ok);
  stages.next("双人视野");
  // Keep the second player's foreground surface independent of the first player's browser.
  const otherBrowser = await browser.browserType().launch(launchOptions);
  stages.ok("玩家 B 独立浏览器已启动");
  try {
    // The runner also traces contexts created by this separately launched BrowserType instance.
    const otherContext = await otherBrowser.newContext({ baseURL, viewport });
    stages.ok("玩家 B 上下文已创建");
    await otherContext.addInitScript(() => performance.setResourceTimingBufferSize(4096));
    const other = await enterSecondPlayer(otherContext, stages.ok);
    stages.ok("玩家 B 出生坐标已核对");
    await second.bringToFront();
    await expect(second.getByTestId("nearby-count")).toHaveText(/^附近 [1-9]\d* 人$/);
    await other.bringToFront();
    await expect.poll(() => other.evaluate(() => document.visibilityState)).toBe("visible");
    stages.ok("玩家 B 前台可见性已核对");
    await expect(other.getByTestId("nearby-count")).toHaveText(/^附近 [1-9]\d* 人$/);
    stages.ok("两端附近人数已核对");
    const aId = aAtMeeting.avatar.accountId;
    const bId = await other.locator('[data-testid="visible-avatar"][data-self="true"]').getAttribute("data-account");
    if (!bId) throw new Error("玩家 B 的世界角色标记缺失");
    expect(bId).not.toBe(aId);
    const aTile = aAtMeeting.avatar.tile;
    const bTile = { x: 61, y: 35 };
    const aCenter = { x: aTile.x + 0.5, y: aTile.y + 0.5 };
    const bCenter = { x: bTile.x + 0.5, y: bTile.y + 0.5 };
    const observers = [
      { page: second, id: bId, selfTile: aTile, center: aCenter, peerTile: bTile },
      { page: other, id: aId, selfTile: bTile, center: bCenter, peerTile: aTile },
    ];

    await Promise.all(observers.map(async observer => {
      await expect(observer.page.locator('[data-testid="visible-avatar"][data-self="false"][data-account="' + observer.id + '"]'))
        .toHaveCount(1);
      await expect.poll(async () => {
        const seen = await observePeer(observer.page, observer.id);
        return { server: seen.server, local: seen.local, peer: seen.peer, controller: seen.controller };
      }, { timeout: 45_000, intervals: [300, 1000] }).toEqual({
        server: observer.selfTile, local: observer.center, peer: observer.peerTile, controller: "Human",
      });
    }));
    stages.ok("双人实时世界状态已核对");

    // The grass between the separate avatar tiles must still render as terrain.
    const reference = terrainSample({ x: 62, y: 35 });
    await Promise.all(observers.map(async observer => {
      const canvas = observer.page.getByTestId("world-canvas");
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      const { selfFacing, peerFacing } = await observePeer(observer.page, observer.id);
      if (!selfFacing || !peerFacing) throw new Error("双人朝向缺失");
      const samples = [
        ...scholarSamples(observer.selfTile, selfFacing),
        reference,
        ...scholarSamples(observer.peerTile, peerFacing),
      ];
      await expect.poll(() => readWorldPixels(canvas, observer.center, samples), { timeout: 15_000 })
        .toEqual(samples.map(sample => sample.rgba));
      note("Canvas self=" + JSON.stringify(observer.selfTile) + ", peer=" + JSON.stringify(observer.peerTile)
        + ", selfFacing=" + selfFacing + ", peerFacing=" + peerFacing
        + "; both sprites and the intervening grass match");
    }));
    await shot(second, "two-players-a");
    await shot(other, "two-players");
    stages.ok("双人截图已写入、两端角色像素和参考地形已核对");
  } finally { await otherBrowser.close(); }
});
