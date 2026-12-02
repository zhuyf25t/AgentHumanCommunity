import { expect, test, chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ActorSchema, SelfStatusSchema } from "../src/infrastructure/contract";

const removed = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
test.use({ browserName: "chromium", launchOptions: { channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: removed } });
test.describe.configure({ mode: "serial" });

type Audit = {
  connections: number; welcomes: number; peers: string[]; lastServerTile?: string;
  changes: { at: number; peers: string[] }[];
};
declare global { interface Window { presenceAudit: Audit } }
let a: BrowserContext, b: BrowserContext;
let world: Page, observer: Page, cover: Page;
let aId: string, bId: string, folder: string;
let initialSession: string;
let coverWorldSockets: number;

type OwnedBrowser = { child: ChildProcess; profile: string; browser?: Browser };
let playerProcess: OwnedBrowser | undefined;
let origin: string;

async function verifyLaunch(browser: Browser, role: "A" | "B") {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { arguments: argv } = await cdp.send("Browser.getBrowserCommandLine");
    const expectedExecutable = chromium.executablePath();
    const [executable, ...args] = argv;
    if (!executable) throw new Error(role + " 未报告浏览器可执行文件");
    const sanitized = args.map(arg => {
      if (arg === "about:blank" || /^--[\w-]+$/.test(arg) || /^--headless=(new|old)$/.test(arg)
          || arg === "--remote-debugging-address=127.0.0.1" || arg === "--remote-debugging-port=0") return arg;
      return arg.startsWith("--") ? arg.split("=")[0] + "=<redacted>" : "<redacted>";
    });
    log(role + ": Chromium " + browser.version() + ", Browser.getBrowserCommandLine (sanitized): "
      + [basename(executable), ...sanitized].join(" "));
    expect(realpathSync(executable) === realpathSync(expectedExecutable), role + " 应运行完整 Chromium").toBe(true);
    expect(args.some(arg => arg === "--headless" || arg.startsWith("--headless="))).toBe(true);
    for (const flag of removed) expect(args.some(arg => arg.split("=")[0] === flag)).toBe(false);
  } finally { await cdp.detach(); }
}

async function launchPlayer() {
  const profile = mkdtempSync(join(tmpdir(), "ahc-presence-A-"));
  // The dynamically allocated loopback port is written by Chromium into this fresh private profile.
  const child = spawn(chromium.executablePath(), [
    "--headless=new", "--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-sync",
    "--window-size=1440,900",
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  const item: OwnedBrowser = { child, profile };
  playerProcess = item;
  await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  const portFile = join(profile, "DevToolsActivePort");
  const deadline = performance.now() + 15_000;
  let port = 0;
  while (!port && performance.now() < deadline && child.exitCode === null) {
    if (existsSync(portFile)) port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
    if (!port) await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("A 无头 Chromium 未启动本机调试端口");
  item.browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true, timeout: 15_000 });
  const context = item.browser.contexts()[0];
  if (!context) throw new Error("A 未找到原生默认上下文");
  await verifyLaunch(item.browser, "A");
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
            const pos = frame.self.avatar.tile;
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
  const page = await context.newPage();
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

async function observation() {
  return observer.evaluate(id => {
    const hud = document.querySelector('[data-testid="nearby-count"]')?.textContent ?? "";
    const match = /^附近 (\d+) 人$/.exec(hud);
    return { hud, count: match ? Number(match[1]) : -1, hasA: window.presenceAudit.peers.includes(id),
      peers: window.presenceAudit.peers.length,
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
  await expect.poll(observation).toMatchObject({ count: 1, peers: 1, hasA: true, connection: "已连接" });
  await expect.poll(() => world.evaluate(id => window.presenceAudit.peers.includes(id), bId)).toBe(true);
}

async function playerSession() {
  const cookie = (await a.cookies(origin)).find(item => item.name === "ahc_session");
  if (!cookie?.value) throw new Error("A 缺少注册时的会话");
  return createHash("sha256").update(cookie.value).digest("hex");
}

async function checkIsolation(phase: string, expectedWorldPages: number) {
  const connected = playerProcess?.browser?.isConnected() === true;
  const state = {
    connected,
    sameContext: cover.context() === a && a.pages().includes(cover),
    sameSession: connected && await playerSession() === initialSession,
    keepPage: cover.url() === origin + "/people" ? "/people" : "unexpected",
    worldPages: a.pages().filter(page => new URL(page.url()).pathname === "/").length,
    worldSocketsFromKeepPage: coverWorldSockets,
  };
  log("A isolation " + phase + ": " + JSON.stringify(state));
  expect(state).toEqual({ connected: true, sameContext: true, sameSession: true,
    keepPage: "/people", worldPages: expectedWorldPages, worldSocketsFromKeepPage: 0 });
}

async function closeWorld(phase: string) {
  const worldPages = a.pages().filter(p => new URL(p.url()).pathname === "/");
  expect(worldPages).toHaveLength(1);
  expect(worldPages[0] === world).toBe(true);
  await world.close();
  expect(a.pages().filter(p => new URL(p.url()).pathname === "/")).toHaveLength(0);
  await checkIsolation(phase, 0);
}

test.beforeAll(async ({ baseURL, browser }, info) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error("需要 Vite baseURL");
  origin = new URL(baseURL).origin;
  folder = process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("presence");
  mkdirSync(folder, { recursive: true });
  log("\n" + new Date().toISOString() + " | A native headless Chromium (CDP noDefaults); B full headless Chromium");
  a = await launchPlayer();
  await verifyLaunch(browser, "B");
  b = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await Promise.all([observeSockets(a), observeSockets(b)]);
  [aId, bId] = await Promise.all([register(a), register(b)]);
  expect(aId === bId, "A 与 B 应是独立账号").toBe(false);
  initialSession = await playerSession();
  // Reserve Chromium's original startup tab for the entire suite. World pages always get their own tab.
  cover = a.pages().find(page => page.url() === "about:blank")
    ?? await a.waitForEvent("page", page => page.url() === "about:blank");
  coverWorldSockets = 0;
  cover.on("websocket", socket => {
    const endpoint = new URL(socket.url());
    if (endpoint.host === new URL(origin).host && endpoint.pathname === "/ws") coverWorldSockets++;
  });
  await cover.goto(origin + "/people");
  world = await enter(a);
  observer = await enter(b);
  expect((await windowOf(cover)).windowId).toBe((await windowOf(world)).windowId);
  await checkIsolation("setup", 1);
  log("Separate native processes and profiles for A/B; A /people and A / are tabs in the same window. Counted only same-origin /ws.");
});

async function closePlayer() {
  if (!playerProcess) return;
  const { browser, child, profile } = playerProcess;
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

test.afterAll(async () => {
  try {
    if (b) await b.close();
  } finally {
    await closePlayer();
  }
});

test("P1 隐藏世界标签页至少六分钟，观察者每十秒仍见 A，并且无需重连", async () => {
  test.setTimeout(420_000);
  await ready();
  await world.bringToFront();
  await cover.bringToFront();
  await checkIsolation("P1-cover", 1);
  const start = performance.now();
  let hiddenSamples = 0;
  for (let seconds = 0; seconds <= 360; seconds += 10) {
    await at(start, seconds);
    const s = await sample("P1", start, world);
    hasPlayer(s);
    if (s.a?.visibility === "hidden") hiddenSamples++;
    expect(s.a).toMatchObject({ welcomes: 1, sockets: 1, connection: "已连接" });
  }
  log("P1 hidden samples: " + hiddenSamples);
  expect(hiddenSamples).toBeGreaterThan(0);
  expect(performance.now() - start).toBeGreaterThanOrEqual(360_000);
  await world.bringToFront();
  const back = await sample("P1-back", start, world);
  expect(back.a).toMatchObject({ welcomes: 1, connection: "已连接" });
  await world.screenshot({ path: join(folder, "r1-p1-back.png"), fullPage: true, timeout: 15_000 });
  await checkIsolation("P1-back", 1);
});

test("P2 关闭最后一个世界页，宽限期内仍在场，100 秒内离开并保持", async () => {
  test.setTimeout(150_000);
  await ready();
  const initial = await sample("P2-before", performance.now(), world);
  hasPlayer(initial);
  const start = performance.now();
  const closedAt = Date.now();
  await closeWorld("P2-closed");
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
  await checkIsolation("P2-end", 0);
});

test("P3 关闭后 30 秒重新入场，原位置保留且观察者持续 120 秒看到 A", async () => {
  test.setTimeout(170_000);
  if (world.isClosed()) world = await enter(a);
  await checkIsolation("P3-start", 1);
  // Mark a real non-spawn tile before timing. A normal reload must receive it in the initial Status.
  const target = { x: 62, y: 35 };
  const response = await a.request.post(origin + "/api/v1/world/teleport", {
    headers: { "X-AHC-CSRF": "1" }, data: { target },
  });
  expect(response.status()).toBe(200);
  const landed = SelfStatusSchema.parse(await response.json());
  expect(landed.avatar.accountId === aId).toBe(true);
  expect(landed.avatar.tile).toEqual(target);
  const marker = "(" + target.x + ", " + target.y + ")";
  await world.reload({ waitUntil: "domcontentloaded" });
  await expect(world.getByTestId("connection-state")).toHaveText("已连接");
  await expect.poll(() => world.evaluate(() => window.presenceAudit.lastServerTile)).toBe(marker);
  await expect(world.getByTestId("minimap-coords")).toHaveText(marker);
  log("P3 preflight: authenticated teleport HTTP 200; reload Status and HUD confirmed " + marker);
  await ready();
  const before = await sample("P3-before", performance.now(), world);
  hasPlayer(before);
  const tile = before.a!.tile;
  expect(tile).not.toBe("(61, 35)");
  await expect.poll(() => world.evaluate(() => window.presenceAudit.lastServerTile)).toBe(tile);
  const start = performance.now();
  const closedAt = Date.now();
  await closeWorld("P3-closed");
  for (let seconds = 0; seconds <= 120; seconds += 5) {
    await at(start, seconds);
    const s = await sample("P3", start, world.isClosed() ? undefined : world);
    hasPlayer(s);
    if (seconds === 30) {
      log("P3 reopen requested at +" + ((performance.now() - start) / 1000).toFixed(3) + "s");
      world = await enter(a);
      await expect(world.getByTestId("minimap-coords")).toHaveText(tile);
      await expect.poll(() => world.evaluate(() => window.presenceAudit.lastServerTile)).toBe(tile);
      await checkIsolation("P3-reopened", 1);
      log("P3 reopened in same browser context; tile before/after=" + tile + "/" + await world.getByTestId("minimap-coords").innerText());
    }
  }
  const vanished = await observer.evaluate(({ id, since }) =>
    window.presenceAudit.changes.some(x => x.at >= since && !x.peers.includes(id)), { id: aId, since: closedAt });
  log("P3 server Roster absent during observation=" + vanished);
  expect(vanished).toBe(false);
});
