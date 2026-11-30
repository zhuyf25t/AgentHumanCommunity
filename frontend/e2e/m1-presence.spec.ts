import { expect, test, chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ActorSchema } from "../src/infrastructure/contract";

const removed = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
test.use({ browserName: "chromium", headless: false, launchOptions: { ignoreDefaultArgs: removed }, viewport: null });
test.describe.configure({ mode: "serial" });

type Audit = {
  connections: number; welcomes: number; peers: string[]; lastServerTile?: string;
  changes: { at: number; peers: string[] }[];
};
declare global { interface Window { presenceAudit: Audit } }
let a: BrowserContext, b: BrowserContext;
let world: Page, observer: Page, cover: Page;
let aId: string, bId: string, folder: string;

type OwnedBrowser = { child: ChildProcess; profile: string; browser?: Browser };
const owned: OwnedBrowser[] = [];
let origin: string;

type Rect = { left: number; top: number; width: number; height: number };
async function readDisplay(tab: Page) {
  return tab.evaluate(() => {
    const display = screen as Screen & { availLeft: number; availTop: number };
    return {
      screenCss: { width: display.width, height: display.height },
      workArea: { left: display.availLeft, top: display.availTop, width: display.availWidth, height: display.availHeight },
      devicePixelRatio, effectiveDpi: 96 * devicePixelRatio,
      screenPixelsFromCss: { width: Math.round(display.width * devicePixelRatio), height: Math.round(display.height * devicePixelRatio) },
    };
  });
}

function screenLayout(area: Rect) {
  // Leave room for native window borders. Stack on narrower displays to keep pages usable.
  const gap = 16;
  const sideBySide = area.width >= 2 * 500 + 3 * gap;
  const width = sideBySide ? Math.floor((area.width - 3 * gap) / 2) : area.width - 2 * gap;
  const height = sideBySide ? area.height - 2 * gap : Math.floor((area.height - 3 * gap) / 2);
  const first = { left: area.left + gap, top: area.top + gap, width, height };
  const second = { ...first, left: first.left + (sideBySide ? width + gap : 0),
    top: first.top + (sideBySide ? 0 : height + gap) };
  return { area, first, second };
}

async function launchNative(executable: string, label: string, frame: Rect) {
  const profile = mkdtempSync(join(tmpdir(), "ahc-presence-" + label + "-"));
  // The dynamically allocated loopback port is written by Chromium into this fresh private profile.
  const child = spawn(executable, [
    "--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-sync",
    `--window-position=${frame.left},${frame.top}`, `--window-size=${frame.width},${frame.height}`,
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank",
  ], { stdio: "ignore", windowsHide: false });
  const item: OwnedBrowser = { child, profile };
  owned.push(item);
  await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  const portFile = join(profile, "DevToolsActivePort");
  const deadline = performance.now() + 15_000;
  let port = 0;
  while (!port && performance.now() < deadline && child.exitCode === null) {
    if (existsSync(portFile)) port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
    if (!port) await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(label + " 有头 Chromium 未启动本机调试端口");
  item.browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true, timeout: 15_000 });
  const context = item.browser.contexts()[0];
  if (!context) throw new Error(label + " 未找到原生默认上下文");
  const cdp = await item.browser.newBrowserCDPSession();
  try {
    const { arguments: argv } = await cdp.send("Browser.getBrowserCommandLine");
    const sanitized = argv.map((arg, index) => index === 0 ? basename(arg)
      : arg.startsWith("--user-data-dir=") ? "--user-data-dir=<temporary profile>" : arg);
    log(label + ": Chromium " + item.browser.version() + ", Browser.getBrowserCommandLine (sanitized): " + sanitized.join(" "));
    expect(argv.some(arg => arg === "--headless" || arg.startsWith("--headless="))).toBe(false);
    for (const flag of removed) expect(argv.some(arg => arg.split("=")[0] === flag)).toBe(false);
  } finally { await cdp.detach(); }
  return context;
}

function log(message: string) {
  appendFileSync(join(folder, "r1-presence-samples.txt"), message + "\n", "utf8");
}

// Install before app startup; observe native message delivery without sending client frames or changing timers.
async function observeSockets(context: BrowserContext) {
  await context.addInitScript(() => {
    const audit: Audit = { connections: 0, welcomes: 0, peers: [], changes: [] };
    window.presenceAudit = audit;
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        const endpoint = new URL(this.url);
        if (endpoint.pathname !== "/ws" || endpoint.host !== location.host) return;
        audit.connections++;
        this.addEventListener("message", e => {
          if (typeof e.data !== "string") return;
          const frame = JSON.parse(e.data);
          if (frame.kind === "Welcome") audit.welcomes++;
          if (frame.kind === "Status") {
            const pos = frame.self.avatar.pos;
            audit.lastServerTile = "(" + Math.floor(pos.x) + ", " + Math.floor(pos.y) + ")";
          }
          if (frame.kind === "Roster") {
            const peers = (frame.avatars as { accountId: string }[]).map(v => v.accountId).sort();
            if (peers.join() !== audit.peers.join()) audit.changes.push({ at: Date.now(), peers });
            audit.peers = peers;
          }
        });
      }
    };
  });
}

async function register(context: BrowserContext) {
  const handle = "presence_" + randomBytes(5).toString("hex");
  const response = await context.request.post(origin + "/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(response.status()).toBe(200);
  return ActorSchema.parse(await response.json()).account.id;
}

async function enter(context: BrowserContext) {
  const page = context.pages().find(tab => tab.url() === "about:blank") ?? await context.newPage();
  await page.goto(origin + "/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect.poll(() => page.evaluate(() => window.presenceAudit.welcomes)).toBe(1);
  return page;
}

async function windowOf(tab: Page) {
  const session = await tab.context().newCDPSession(tab);
  try { return await session.send("Browser.getWindowForTarget"); }
  finally { await session.detach(); }
}

async function verifyLayout(primaryArea: Rect) {
  async function geometry(tab: Page) {
    const [native, viewport] = await Promise.all([windowOf(tab), tab.evaluate(() => ({
      width: innerWidth, height: innerHeight, devicePixelRatio,
      screenWidth: screen.width, screenHeight: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight,
    }))]);
    return { ...native, viewport };
  }
  let previous = "";
  await expect(async () => {
    const windows = await Promise.all([geometry(world), geometry(observer)]);
    const line = "CDP Browser.getWindowForTarget + actual CSS viewport [A,B]: " + JSON.stringify(windows);
    if (line !== previous) { log(line); previous = line; }
    function checkedRect({ bounds, viewport }: Awaited<ReturnType<typeof geometry>>) {
      const { left, top, width, height } = bounds;
      if (left === undefined || top === undefined || width === undefined || height === undefined) {
        throw new Error("Chromium 缺少原生窗口矩形");
      }
      expect(bounds.windowState).toBe("normal");
      expect(viewport.width).toBeGreaterThan(0);
      expect(viewport.height).toBeGreaterThan(0);
      expect(width).toBeGreaterThanOrEqual(viewport.width);
      expect(height).toBeGreaterThanOrEqual(viewport.height);
      expect(left).toBeGreaterThanOrEqual(primaryArea.left);
      expect(top).toBeGreaterThanOrEqual(primaryArea.top);
      expect(left + width).toBeLessThanOrEqual(primaryArea.left + primaryArea.width);
      expect(top + height).toBeLessThanOrEqual(primaryArea.top + primaryArea.height);
      return { left, top, right: left + width, bottom: top + height };
    }
    const a = checkedRect(windows[0]), b = checkedRect(windows[1]);
    expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
      "A 与 B 的原生窗口应互不遮挡").toBe(true);
  }).toPass({ timeout: 5_000 });
}

async function visible(tab: Page) {
  return tab.evaluate(() => document.visibilityState);
}

async function observation() {
  return observer.evaluate(id => {
    const hud = document.querySelector('[data-testid="nearby-count"]')?.textContent ?? "";
    const match = /^附近 (\d+) 人$/.exec(hud);
    return { hud, count: match ? Number(match[1]) : -1, hasA: window.presenceAudit.peers.includes(id),
      peers: window.presenceAudit.peers.length, visibility: document.visibilityState,
      connection: document.querySelector('[data-testid="connection-state"]')?.textContent ?? "" };
  }, aId);
}

async function sample(phase: string, started: number, tab?: Page) {
  const observationTime = performance.now();
  const [bState, aState] = await Promise.all([
    observation(),
    tab ? tab.evaluate(() => ({
      visibility: document.visibilityState, welcomes: window.presenceAudit.welcomes, sockets: window.presenceAudit.connections,
      connection: document.querySelector('[data-testid="connection-state"]')?.textContent ?? "",
      tile: document.querySelector('[data-testid="minimap-coords"]')?.textContent ?? "",
    })) : Promise.resolve(null),
  ]);
  log(phase + " +" + ((observationTime - started) / 1000).toFixed(3) + "s  B=" + JSON.stringify(bState)
    + "  A=" + (aState ? JSON.stringify(aState) : "all world tabs closed"));
  expect(bState.visibility).toBe("visible");
  expect(bState.connection).toBe("已连接");
  expect(bState.count).toBeGreaterThanOrEqual(0);
  return { b: bState, a: aState };
}

function hasPlayer(reading: Awaited<ReturnType<typeof sample>>) {
  expect(reading.b.count).toBeGreaterThanOrEqual(1);
  expect(reading.b.hasA).toBe(true);
}

async function at(started: number, seconds: number) {
  // Wall time is measured on the Node host, independently of the hidden page's JS timers.
  const remaining = started + seconds * 1000 - performance.now();
  if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)));
}

async function ready() {
  await observer.bringToFront();
  await expect.poll(observation).toMatchObject({ count: 1, peers: 1, hasA: true, visibility: "visible", connection: "已连接" });
  await expect.poll(() => world.evaluate(id => window.presenceAudit.peers.includes(id), bId)).toBe(true);
}

async function closeWorld() {
  const worldPages = a.pages().filter(p => new URL(p.url()).pathname === "/");
  expect(worldPages).toHaveLength(1);
  expect(worldPages[0] === world).toBe(true);
  await world.close();
  expect(a.pages().filter(p => new URL(p.url()).pathname === "/")).toHaveLength(0);
}

test.beforeAll(async ({ baseURL }, info) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("需要 Vite baseURL");
  origin = new URL(baseURL).origin;
  folder = process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("presence");
  mkdirSync(folder, { recursive: true });
  log("\n" + new Date().toISOString() + " | headed Chromium; native viewport and visibility; connectOverCDP(noDefaults:true)");
  // Read the real display before creating B. The default CDP context has no viewport or focus emulation.
  a = await launchNative(chromium.executablePath(), "A", { left: 16, top: 16, width: 640, height: 480 });
  const blank = a.pages().find(tab => tab.url() === "about:blank") ?? await a.newPage();
  const desktop = await readDisplay(blank);
  const layout = screenLayout(desktop.workArea);
  log("Native Chromium display (CSS px, scale and derived physical resolution): " + JSON.stringify(desktop));
  log("Native window layout (DIP): " + JSON.stringify(layout));
  const session = await a.newCDPSession(blank);
  try {
    const { windowId, bounds } = await session.send("Browser.getWindowForTarget");
    if (bounds.windowState !== "normal") await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
    await session.send("Browser.setWindowBounds", { windowId, bounds: layout.first });
  } finally { await session.detach(); }
  b = await launchNative(chromium.executablePath(), "B", layout.second);
  await Promise.all([observeSockets(a), observeSockets(b)]);
  [aId, bId] = await Promise.all([register(a), register(b)]);
  world = await enter(a);
  observer = await enter(b);
  await verifyLayout(layout.area);
  cover = await a.newPage();
  await cover.goto(origin + "/people");
  expect((await windowOf(cover)).windowId).toBe((await windowOf(world)).windowId);
  log("Separate native processes and profiles for A/B; A /people and A / are tabs in the same window. Counted only same-origin /ws.");
});

test.afterAll(async () => {
  for (const { browser, child, profile } of owned) {
    if (browser?.isConnected()) {
      const control = await browser.newBrowserCDPSession();
      await control.send("Browser.close").catch(() => {});
      await browser.close();
    }
    const stopped = () => !child.pid || child.exitCode !== null || child.signalCode !== null;
    const until = performance.now() + 5_000;
    while (!stopped() && performance.now() < until) await new Promise(resolve => setTimeout(resolve, 100));
    if (!stopped()) {
      const exited = new Promise<void>(resolve => child.once("exit", () => resolve()));
      child.kill();
      await exited;
    }
    // Only remove this run's fresh local profile, after its Chromium has exited.
    const real = realpathSync(profile);
    if (dirname(real) !== realpathSync(tmpdir()) || !basename(real).startsWith("ahc-presence-")) {
      throw new Error("临时浏览器 profile 路径不符");
    }
    rmSync(real, { recursive: true, force: false, maxRetries: 8, retryDelay: 200 });
  }
});

test("P1 隐藏世界标签页至少六分钟，观察者每十秒仍见 A，并且无需重连", async () => {
  test.setTimeout(420_000);
  await ready();
  await cover.bringToFront();
  await expect.poll(() => Promise.all([visible(world), visible(cover)])).toEqual(["hidden", "visible"]);
  // Keep /people selected in A and give the independent observer window foreground for all samples.
  await observer.bringToFront();
  await expect.poll(() => Promise.all([visible(world), visible(observer)])).toEqual(["hidden", "visible"]);
  log("P1 setup: A selected /people; after foregrounding B: A world=hidden, B observer=visible, A /people=" + await visible(cover));
  const start = performance.now();
  for (let seconds = 0; seconds <= 360; seconds += 10) {
    await at(start, seconds);
    const s = await sample("P1", start, world);
    hasPlayer(s);
    expect(s.a).toMatchObject({ visibility: "hidden", welcomes: 1, sockets: 1, connection: "已连接" });
  }
  expect(performance.now() - start).toBeGreaterThanOrEqual(360_000);
  await world.bringToFront();
  await expect.poll(() => visible(world)).toBe("visible");
  const back = await sample("P1-back", start, world);
  hasPlayer(back);
  expect(back.a).toMatchObject({ visibility: "visible", welcomes: 1, sockets: 1, connection: "已连接" });
  await world.screenshot({ path: join(folder, "r1-p1-back.png"), fullPage: true, timeout: 15_000 });
  await observer.bringToFront();
});

test("P2 关闭最后一个世界页，宽限期内仍在场，100 秒内离开并保持", async () => {
  test.setTimeout(150_000);
  await ready();
  const initial = await sample("P2-before", performance.now(), world);
  hasPlayer(initial);
  const start = performance.now();
  const closedAt = Date.now();
  await closeWorld();
  await observer.bringToFront();
  let sawZero = false;
  for (let seconds = 0; seconds <= 105; seconds += 5) {
    await at(start, seconds);
    const s = await sample("P2", start);
    if (seconds <= 85) hasPlayer(s);
    if (seconds === 60) await observer.screenshot({ path: join(folder, "r1-p2-during.png"), fullPage: true, timeout: 15_000 });
    if (sawZero || seconds >= 100) { expect(s.b.count).toBe(0); expect(s.b.hasA).toBe(false); }
    if (s.b.count === 0 && !sawZero) {
      sawZero = true;
      await observer.screenshot({ path: join(folder, "r1-p2-after.png"), fullPage: true, timeout: 15_000 });
    }
  }
  const changes = await observer.evaluate(({ id, since }) =>
    window.presenceAudit.changes.filter(x => x.at >= since).map(x => ({ t: x.at - since, hasA: x.peers.includes(id) })),
    { id: aId, since: closedAt });
  log("P2 server Roster membership transitions (ms after close request): " + JSON.stringify(changes));
  const firstAbsent = changes.find(x => !x.hasA);
  expect(firstAbsent).toBeDefined();
  expect(firstAbsent!.t).toBeGreaterThanOrEqual(85_000);
  expect(firstAbsent!.t).toBeLessThanOrEqual(100_000);
  expect(changes.filter(x => x.t >= firstAbsent!.t).every(x => !x.hasA)).toBe(true);
});

test("P3 关闭后 30 秒重新入场，原位置保留且观察者持续 120 秒看到 A", async () => {
  test.setTimeout(170_000);
  if (world.isClosed()) world = await enter(a);
  // Move off the spawn tile so a reset to spawn cannot satisfy the recovery assertion.
  await world.bringToFront();
  await expect(world.getByTestId("connection-state")).toHaveText("已连接");
  await world.keyboard.down("d");
  try { await expect.poll(() => world.getByTestId("minimap-coords").innerText()).toMatch(/^\(6[2-8], 35\)$/); }
  finally { await world.keyboard.up("d"); }
  await ready();
  const before = await sample("P3-before", performance.now(), world);
  hasPlayer(before);
  const tile = before.a!.tile;
  expect(tile).not.toBe("(61, 35)");
  await expect.poll(() => world.evaluate(() => window.presenceAudit.lastServerTile)).toBe(tile);
  const start = performance.now();
  const closedAt = Date.now();
  await closeWorld();
  await observer.bringToFront();
  for (let seconds = 0; seconds <= 120; seconds += 5) {
    await at(start, seconds);
    const s = await sample("P3", start, world.isClosed() ? undefined : world);
    hasPlayer(s);
    if (seconds === 30) {
      log("P3 reopen requested at +" + ((performance.now() - start) / 1000).toFixed(3) + "s");
      world = await enter(a);
      await expect(world.getByTestId("minimap-coords")).toHaveText(tile);
      await observer.bringToFront();
      log("P3 reopened in same browser context; tile before/after=" + tile + "/" + await world.getByTestId("minimap-coords").innerText());
    }
  }
  const vanished = await observer.evaluate(({ id, since }) =>
    window.presenceAudit.changes.some(x => x.at >= since && !x.peers.includes(id)), { id: aId, since: closedAt });
  expect(vanished).toBe(false);
});
