import { test, expect, chromium, type Browser, type BrowserContext, type Page, type TestInfo } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { ActorSchema, type Tile } from "../src/infrastructure/contract";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";

const removed = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({ browserName: "chromium", launchOptions: { channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: removed } });
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, Math.max(0, ms)));
type Data = Record<string, string | number | boolean | null>;
type Row = Data & { seq: number; utcMs: number; runMs: number; event: string; source: string; tab: string; phase: string };
type Mode = "dev" | "prod";
const changes = {
  css: "/src/styles.css",
  react: "/src/pages/world/WorldPage/index.tsx",
  html: "/index.html",
} as const;

type ViteFiles = { windows: boolean; files: { route: string; absolute: string }[] };
const keys = { d: { dir: "E", x: 1, y: 0 }, a: { dir: "W", x: -1, y: 0 },
  w: { dir: "N", x: 0, y: -1 }, s: { dir: "S", x: 0, y: 1 } } as const;
const map = parseTerrainGrid(readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));

// This same function runs in Chromium before a message leaves the page, and in Node before an HTTP response is logged.
function safeVitePath(value: unknown, catalog: ViteFiles): string {
  if (value === "*") return "*";
  if (typeof value !== "string") return "other";
  let path: string;
  try {
    path = decodeURIComponent(value.split(/[?#]/, 1)[0] ?? "").replaceAll("\\", "/");
  } catch { return "other"; }
  const direct = catalog.files.find(file => file.route === path);
  if (direct) return direct.route;
  if (!path.startsWith("/@fs/")) return "other";
  let actual = path.slice("/@fs/".length);
  if (catalog.windows) actual = actual.replace(/^\/(?=[A-Za-z]:\/)/, "").toLowerCase();
  return catalog.files.find(file => file.absolute === actual)?.route ?? "other";
}

// Serialize only whitelisted game fields, never entire frames, requests or URLs.
// Passed to the page as source, without any Node imports or captured variables.
function normalizeFrame(value: unknown, direction: "sent" | "received"): Data | null {
  const frame = value as { kind?: string; dir?: string; self?: { avatar?: { tile?: Tile } }; tile?: Tile } | null;
  if (direction === "sent") {
    if (frame?.kind === "Walk" && frame.dir && ["N", "E", "S", "W"].includes(frame.dir)) return { kind: "Walk", dir: frame.dir };
    return { kind: frame?.kind === "TakeOver" ? "TakeOver" : "unknown" };
  }
  if (frame?.kind === "Status" || frame?.kind === "Correction") {
    const tile = frame.kind === "Status" ? frame.self?.avatar?.tile : frame.tile;
    return { kind: frame.kind, x: tile?.x ?? null, y: tile?.y ?? null };
  }
  if (frame?.kind === "Welcome" || frame?.kind === "RoleChanged") return { kind: frame.kind };
  return null;
}

type ScreenState = { role: string; hasPeer: boolean; peerX: number | null; peerY: number | null; rosterAt: number | null };
declare global {
  interface Window {
    movementDiagnostic: ScreenState;
    recordMovementDiagnostic: (event: Data) => Promise<void>;
  }
}
function instrument({ origin, peer, catalog }: { origin: string; peer: string; catalog: ViteFiles },
  normalize: typeof safeVitePath, movement: typeof normalizeFrame) {
  if (window !== window.top || location.origin !== origin) return;
  const state: ScreenState = { role: "unknown", hasPeer: false, peerX: null, peerY: null, rosterAt: null };
  window.movementDiagnostic = state;
  const doc = performance.timeOrigin;
  const route = () => location.pathname === "/" ? "/" : location.pathname === "/people" ? "/people" : "other";
  const report = (event: string, fields: Data = {}) => {
    void window.recordMovementDiagnostic({ event, doc, pageMs: performance.now(), route: route(),
      visibility: document.visibilityState, focused: document.hasFocus(), role: state.role, ...fields }).catch(() => {});
  };
  const editing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea, select"));
  report("document", { navigation: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type ?? "unknown" });
  document.addEventListener("visibilitychange", () => report("visibilitychange"), true);
  window.addEventListener("blur", () => report("blur"));
  window.addEventListener("focus", () => report("focus"));
  window.addEventListener("pagehide", () => report("pagehide"), true);
  document.addEventListener("focusin", e => report("focusin", { editable: editing(e.target), trusted: e.isTrusted }), true);
  for (const kind of ["keydown", "keyup"] as const) {
    window.addEventListener(kind, e => {
      if (route() === "/" && !editing(e.target) && /^[wasd]$/i.test(e.key) && !e.ctrlKey && !e.altKey && !e.metaKey) {
        report(kind, { key: e.key.toLowerCase(), repeat: e.repeat, trusted: e.isTrusted });
      }
    }, true);
  }
  const Native = window.WebSocket;
  let next = 0;
  window.WebSocket = class extends Native {
    private gameSocket = 0;
    constructor(input: string | URL, protocols?: string | string[]) {
      super(input, protocols);
      const url = new URL(this.url);
      if (url.host !== location.host) return;
      if (url.pathname !== "/ws") {
        if (protocols === "vite-hmr" || Array.isArray(protocols) && protocols.includes("vite-hmr")) {
          this.addEventListener("message", e => {
            if (typeof e.data !== "string") return;
            try {
              const m = JSON.parse(e.data);
              const safePath = (path: unknown) => normalize(path, catalog);
              if (m.type === "update" && Array.isArray(m.updates)) {
                for (const u of m.updates) report("vite", { kind: "update", path: safePath(u.path), accepted: safePath(u.acceptedPath) });
              } else if (m.type === "full-reload") report("vite", { kind: "full-reload", path: safePath(m.path) });
            } catch { /* Non-JSON Vite messages have no bearing on movement. */ }
          });
        }
        return;
      }
      this.gameSocket = ++next;
      const socket = this.gameSocket;
      report("socket-created", { socket });
      this.addEventListener("close", e => report("socket-closed", { socket, code: e.code }));
      this.addEventListener("message", e => {
        if (typeof e.data !== "string") return;
        let frame;
        try { frame = JSON.parse(e.data); } catch { return; }
        if (frame.kind === "Roster") {
          const other = Array.isArray(frame.avatars) ? frame.avatars.find((avatar: { accountId: string }) => avatar.accountId === peer) : undefined;
          state.hasPeer = !!other;
          state.peerX = other?.tile?.x ?? null;
          state.peerY = other?.tile?.y ?? null;
          state.rosterAt = performance.now();
          return;
        }
        if (frame.kind === "Welcome" || frame.kind === "RoleChanged") {
          state.role = ["Pilot", "Occupied", "Monitor"].includes(frame.role) ? frame.role : "other";
        }
        const fields = movement(frame, "received");
        if (fields) report("frame", { socket, direction: "received", ...fields });
      });
    }
    override send(data: string | ArrayBufferLike | Blob | ArrayBufferView) {
      super.send(data);
      if (!this.gameSocket) return;
      let frame;
      try { if (typeof data === "string") frame = JSON.parse(data); } catch { /* Opaque payload. */ }
      report("frame", { socket: this.gameSocket, direction: "sent", ...movement(frame, "sent") });
    }
  };
}

class Journal {
  rows: Row[] = [];
  phase = "setup";
  labels = new Map<Page, string>();
  attachments = new Map<Page, Promise<void>>();
  private start = performance.now();
  private viteCatalog: ViteFiles = {
    windows: process.platform === "win32",
    files: Object.values(changes).map(route => {
      const absolute = realpathSync(resolve(process.cwd(), "." + route)).replaceAll("\\", "/");
      return { route, absolute: process.platform === "win32" ? absolute.toLowerCase() : absolute };
    }),
  };
  private nextExtra = 0;
  constructor(readonly folder: string, readonly origin: string, readonly mode: Mode) {
    mkdirSync(folder, { recursive: true });
    for (const name of ["r1-diag-events.jsonl", "r1-diag-summary.jsonl"]) {
      if (existsSync(join(folder, name))) throw new Error("诊断证据目录已使用");
    }
  }
  write(source: string, tab: string, event: string, data: Data = {}) {
    const row = { ...data, seq: this.rows.length + 1, utcMs: Date.now(), runMs: performance.now() - this.start, phase: this.phase, source, tab, event };
    this.rows.push(row);
    appendFileSync(join(this.folder, "r1-diag-events.jsonl"), JSON.stringify(row) + "\n");
    return row;
  }
  mark(phase: string) { this.phase = phase; return this.write("node", "-", "phase"); }
  label(page: Page, player: string) {
    if (!this.labels.has(page)) this.labels.set(page, player + "-extra-" + (++this.nextExtra));
    return this.labels.get(page)!;
  }
  async observe(context: BrowserContext, player: string, peer: string) {
    await context.exposeBinding("recordMovementDiagnostic", ({ page, frame }, record: Data) => {
      if (frame !== page.mainFrame()) return;
      const { event, ...data } = record;
      this.write("page", this.label(page, player), String(event), data);
    });
    // Init scripts execute in a separate JS realm. Pass both closed-over inputs and the shared, self-contained normalizer.
    const inputs = JSON.stringify({ origin: this.origin, peer, catalog: this.viteCatalog });
    await context.addInitScript({ content: "(" + instrument.toString() + ")(" + inputs + ", " + safeVitePath.toString() + ", "
      + normalizeFrame.toString() + ")" });
    const attach = (page: Page) => {
      if (!this.attachments.has(page)) this.attachments.set(page, this.attachPage(page, player).catch(() => {
        this.write("node", this.label(page, player), "instrumentation-lost");
      }));
    };
    context.on("page", attach);
    context.pages().forEach(attach);
  }
  async attachPage(page: Page, player: string) {
    const tab = () => this.label(page, player);
    page.on("close", () => this.write("node", tab(), "page-closed"));
    page.on("request", req => {
      const url = new URL(req.url());
      if (url.origin !== this.origin || url.pathname !== "/api/v1/world/teleport") return;
      let target;
      try { target = req.postDataJSON()?.target; } catch { /* No JSON target. */ }
      this.write("node", tab(), "teleport-request", { method: req.method(), x: target?.x ?? null, y: target?.y ?? null });
    });
    page.on("response", async res => {
      const url = new URL(res.url());
      if (url.origin !== this.origin) return;
      const path = safeVitePath(url.pathname, this.viteCatalog);
      if (path !== "other" && path !== "*" && url.searchParams.has("t")) {
        this.write("node", tab(), "module-response", { path, status: res.status() });
      }
      if (url.pathname !== "/api/v1/world/teleport") return;
      let pos;
      try { pos = (await res.json()).avatar?.tile; } catch { /* Still record the status. */ }
      this.write("node", tab(), "teleport-response", { status: res.status(), x: pos?.x ?? null, y: pos?.y ?? null });
    });
    // Capture transport independently. Each socket retains its creation loader across document changes.
    const cdp = await page.context().newCDPSession(page);
    let loader = 0, nextSocket = 0;
    const sockets = new Map<string, { socket: number; loader: number }>();
    cdp.on("Page.frameNavigated", ({ frame }) => {
      if (frame.parentId) return;
      loader++;
      const url = new URL(frame.url);
      const route = url.origin === this.origin && ["/", "/people"].includes(url.pathname) ? url.pathname : "other";
      this.write("cdp", tab(), "navigation", { loader, route });
    });
    cdp.on("Network.webSocketCreated", e => {
      const url = new URL(e.url);
      if (!["ws:", "wss:"].includes(url.protocol) || url.host !== new URL(this.origin).host || url.pathname !== "/ws") return;
      const link = { loader, socket: ++nextSocket };
      sockets.set(e.requestId, link);
      this.write("cdp", tab(), "socket-created", link);
    });
    for (const [name, direction] of [["Network.webSocketFrameSent", "sent"], ["Network.webSocketFrameReceived", "received"]] as const) {
      cdp.on(name, e => {
        const link = sockets.get(e.requestId);
        if (!link || e.response.opcode !== 1) return;
        let frame;
        try { frame = JSON.parse(e.response.payloadData); } catch { frame = {}; }
        const fields = normalizeFrame(frame, direction);
        if (fields) this.write("cdp", tab(), "frame", { ...link, wireMs: e.timestamp * 1000, direction, ...fields });
      });
    }
    cdp.on("Network.webSocketClosed", e => {
      const link = sockets.get(e.requestId);
      if (link) this.write("cdp", tab(), "socket-closed", link);
    });
    await Promise.all([cdp.send("Page.enable"), cdp.send("Network.enable")]);
  }
}

async function verifyBrowser(browser: Browser, journal: Journal, role: "A" | "B") {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { arguments: argv } = await cdp.send("Browser.getBrowserCommandLine");
    const [exe, ...args] = argv;
    if (!exe) throw new Error("浏览器未报告可执行文件");
    const safe = args.map(arg => arg === "about:blank" || /^--[\w-]+$/.test(arg) || /^--headless=(new|old)$/.test(arg)
      || arg === "--remote-debugging-address=127.0.0.1" || arg === "--remote-debugging-port=0" ? arg
      : arg.startsWith("--") ? arg.split("=")[0] + "=<redacted>" : "<redacted>");
    journal.write("node", role, "browser", { version: browser.version(), args: [basename(exe), ...safe].join(" ") });
    expect(realpathSync(exe) === realpathSync(chromium.executablePath())).toBe(true);
    expect(args.some(arg => arg.split("=")[0] === "--headless")).toBe(role === "B");
    for (const flag of removed) expect(args.some(arg => arg.split("=")[0] === flag)).toBe(false);
  } finally { await cdp.detach(); }
}

class NativePlayer {
  profile = mkdtempSync(join(tmpdir(), "ahc-movement-"));
  child?: ChildProcess;
  browser?: Browser;
  async launch() {
    const child = this.child = spawn(chromium.executablePath(), [
      "--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-sync", "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0", "--user-data-dir=" + this.profile, "about:blank",
    ], { stdio: "ignore", windowsHide: false });
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    const portFile = join(this.profile, "DevToolsActivePort");
    let port = 0;
    const deadline = performance.now() + 15_000;
    while (!port && performance.now() < deadline && child.exitCode === null) {
      if (existsSync(portFile)) port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
      if (!port) await pause(100);
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("原生 A 无可用本机调试端口");
    return this.browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true, timeout: 15_000 });
  }
  async close() {
    if (this.browser?.isConnected()) {
      const cdp = await this.browser.newBrowserCDPSession();
      await cdp.send("Browser.close").catch(() => {});
      await this.browser.close();
    }
    const child = this.child;
    if (child?.pid) {
      const deadline = performance.now() + 5000;
      while (child.exitCode === null && child.signalCode === null && performance.now() < deadline) await pause(100);
      if (child.exitCode === null && child.signalCode === null) {
        const ended = new Promise<void>(done => child.once("exit", () => done()));
        child.kill();
        await ended;
      }
    }
    const root = realpathSync(this.profile);
    if (dirname(root) !== realpathSync(tmpdir()) || !basename(root).startsWith("ahc-movement-")) throw new Error("临时 profile 不符");
    rmSync(root, { recursive: true, maxRetries: 8, retryDelay: 200 });
  }
}

async function register(context: BrowserContext, origin: string) {
  const handle = "diag_" + randomBytes(6).toString("hex");
  const response = await context.request.post(origin + "/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(response.status()).toBe(200);
  return ActorSchema.parse(await response.json()).account.id;
}
type Scene = { world: Page; keep: Page; observer: Page; journal: Journal };
async function setup(native: Browser, observerBrowser: Browser, b: BrowserContext, journal: Journal): Promise<Scene> {
  await Promise.all([verifyBrowser(native, journal, "A"), verifyBrowser(observerBrowser, journal, "B")]);
  const a = native.contexts()[0];
  if (!a) throw new Error("原生 A 缺少默认上下文");
  const [aId, bId] = await Promise.all([register(a, journal.origin), register(b, journal.origin)]);
  expect(aId === bId).toBe(false);
  await Promise.all([journal.observe(a, "A", bId), journal.observe(b, "B", aId)]);
  const keep = a.pages().find(p => p.url() === "about:blank") ?? await a.waitForEvent("page", p => p.url() === "about:blank");
  journal.labels.set(keep, "A-keep");
  await journal.attachments.get(keep);
  await keep.goto(journal.origin + "/people");
  const world = await a.newPage();
  const observer = await b.newPage();
  journal.labels.set(world, "A-world"); journal.labels.set(observer, "B-world");
  await Promise.all([journal.attachments.get(world), journal.attachments.get(observer)]);
  await Promise.all([world.goto(journal.origin + "/"), observer.goto(journal.origin + "/")]);
  for (const tab of [world, observer]) {
    await expect(tab.getByTestId("connection-state")).toHaveText("已连接");
    await expect.poll(() => tab.evaluate(() => window.movementDiagnostic.hasPeer)).toBe(true);
  }
  const sameWindow = async (page: Page) => {
    const cdp = await page.context().newCDPSession(page);
    try { return (await cdp.send("Browser.getWindowForTarget")).windowId; } finally { await cdp.detach(); }
  };
  expect(await sameWindow(keep)).toBe(await sameWindow(world));
  const devClient = await world.evaluate(() => performance.getEntriesByType("resource").some(entry => new URL(entry.name).pathname === "/@vite/client"));
  journal.write("node", "A-world", "environment", { mode: journal.mode, devClient, sameWindow: true });
  expect(devClient).toBe(journal.mode === "dev");
  return { world, keep, observer, journal };
}
async function readSample(scene: Scene, seconds: number) {
  const read = (p: Page) => p.evaluate(() => ({
    doc: performance.timeOrigin, visibility: document.visibilityState, focused: document.hasFocus(), ...window.movementDiagnostic,
    tile: document.querySelector('[data-testid="minimap-coords"]')?.textContent ?? "",
    connection: document.querySelector('[data-testid="connection-state"]')?.textContent ?? "",
  }));
  const [a, b, keep] = await Promise.all([read(scene.world), read(scene.observer), read(scene.keep)]);
  for (const [tab, state] of [["A-world", a], ["B-world", b], ["A-keep", keep]] as const) {
    scene.journal.write("node", tab, "sample", { seconds, ...state });
  }
  expect(b.connection).toBe("已连接");
  return a;
}
async function hide(scene: Scene, phase: string) {
  scene.journal.mark(phase);
  await scene.world.bringToFront();
  await scene.keep.bringToFront();
  await expect.poll(() => scene.world.evaluate(() => document.visibilityState)).toBe("hidden");
}
function coordsMatch(a: Row, b: Row) {
  return typeof a.x === "number" && typeof a.y === "number" && a.x === b.x && a.y === b.y;
}
const sentWalk = (row: Row) => row.kind === "Walk" && row.direction === "sent";
type Move = { walk: Row; from: Row; to: Row };

// Walk carries a direction, and an accepted or queued request can first return
// an unchanged Status. Attribute motion only when the server's tile advances.
function confirmedWalks(frames: Row[]) {
  const streams = new Map<string, { position?: Row; pending: Row[] }>();
  const moves = new Map<number, Move>();
  for (const row of frames) {
    const key = JSON.stringify([row.tab, row.doc ?? row.loader, row.socket]);
    let stream = streams.get(key);
    if (!stream) {
      stream = { pending: [] };
      streams.set(key, stream);
    }
    if (sentWalk(row)) {
      stream.pending.push(row);
    } else if (row.kind === "Correction") {
      stream.position = row;
      stream.pending = [];
    } else if (row.kind === "Status" && typeof row.x === "number" && typeof row.y === "number") {
      const from = stream.position;
      if (from && typeof from.x === "number" && typeof from.y === "number" && !coordsMatch(from, row)) {
        const dx = row.x - from.x, dy = row.y - from.y;
        const direction = Object.values(keys).find(key => key.x === dx && key.y === dy)?.dir;
        const index = stream.pending.findIndex(walk => walk.dir === direction);
        if (index >= 0) {
          const walk = stream.pending[index]!;
          moves.set(walk.seq, { walk, from, to: row });
          stream.pending.splice(0, index + 1);
        } else {
          stream.pending = [];
        }
      }
      stream.position = row;
    }
  }
  return moves;
}

function corroboratedWalks(pageFrames: Row[], wireFrames: Row[]) {
  const pageMoves = confirmedWalks(pageFrames);
  const wireMoves = [...confirmedWalks(wireFrames).values()];
  const used = new Set<number>();
  const corroborated = new Map<number, Move>();
  for (const move of pageMoves.values()) {
    const { walk } = move;
    // Page socket IDs restart on reload. CDP socket IDs are scoped to the tab.
    const peer = wireMoves.find(({ walk: wire, from, to }) =>
      wire.tab === walk.tab && wire.dir === walk.dir && Math.abs(wire.utcMs - walk.utcMs) < 2000 &&
      !used.has(wire.seq) && coordsMatch(move.from, from) && coordsMatch(move.to, to));
    if (!peer) continue;
    used.add(peer.walk.seq);
    corroborated.set(walk.seq, move);
  }
  return corroborated;
}
function analysis(j: Journal) {
  const page = j.rows.filter(r => r.source === "page" && r.tab.startsWith("A-"));
  const frames = page.filter(r => r.event === "frame");
  const walks = frames.filter(sentWalk);
  const hidden = walks.filter(r => r.visibility === "hidden");
  const wire = j.rows.filter(r => r.source === "cdp" && r.event === "frame" && r.tab.startsWith("A-"));
  const controls = page.filter(r => r.event === "keydown" || r.event === "keyup").length;
  const teleports = j.rows.filter(r => r.tab.startsWith("A-") && r.event === "teleport-request").length;
  const begin = j.rows.find(r => r.event === "phase" && (r.phase === "p1-observe" || r.phase === "a3-observe-start"));
  const end = j.rows.find(r => r.event === "observation-end" && begin && r.seq > begin.seq);
  const during = (r: Row) => !!begin && r.seq > begin.seq && (!end || r.seq < end.seq);
  const windowWalks = walks.filter(during);
  const verified = corroboratedWalks(frames, wire);
  let confirmed = 0, successive = 0, longest = 0;
  let last: Move | undefined;
  for (const walk of windowWalks) {
    const move = verified.get(walk.seq);
    if (walk.visibility === "hidden" && walk.route === "/" && move && during(move.to) && move.to.visibility === "hidden") {
      confirmed++;
      const continuous = last && last.to.tab === move.to.tab && last.to.doc === move.to.doc && last.to.socket === move.to.socket &&
        coordsMatch(last.to, move.from) && !page.some(row => row.tab === walk.tab && row.doc === walk.doc &&
          row.seq > last!.to.seq && row.seq < move.to.seq &&
          (row.kind === "Correction" || row.event === "socket-closed" || row.event === "visibilitychange" && row.visibility !== "hidden"));
      successive = continuous ? successive + 1 : 1;
      longest = Math.max(longest, successive);
      last = move;
    } else { successive = 0; last = undefined; }
  }
  const repeated = longest >= 2;
  const contaminated = controls > 0 || teleports > 0;
  return { walks: walks.length, windowWalks: windowWalks.length, hiddenWalks: hidden.length, confirmed, repeated,
    singleTail: windowWalks.length === 1 && windowWalks[0]?.visibility === "hidden", contaminated,
    windowStartSeq: begin?.seq ?? null, windowEndSeq: end?.seq ?? null, gameKeyEvents: controls, teleports,
    keepSockets: j.rows.filter(r => r.tab === "A-keep" && r.source === "cdp" && r.event === "socket-created").length,
    transportWalks: wire.filter(sentWalk).length };
}

async function touchAndObserve(scene: Scene, target: keyof typeof changes) {
  const { world, journal: j } = scene;
  const path = changes[target];
  const file = resolve(process.cwd(), "." + path);
  const hash = () => createHash("sha256").update(readFileSync(file)).digest("hex");
  await expect.poll(() => world.evaluate(() => document.visibilityState)).toBe("hidden");
  const before = await world.evaluate(() => performance.timeOrigin);
  const start = j.rows.length;
  const original = statSync(file);
  const digest = hash();
  j.write("node", "A-world", "trigger", { target, path, doc: before, sha256: digest, method: "watcher-mtime-only" });
  utimesSync(file, original.atime, new Date(Math.max(Date.now(), original.mtimeMs + 5)));
  expect(hash()).toBe(digest);
  const messages = () => j.rows.slice(start).filter(r => r.source === "page" && r.tab === "A-world" && r.event === "vite"
    && r.doc === before && (r.kind === "full-reload" || r.path === path || r.accepted === path));
  await expect.poll(() => messages().length, { timeout: 20_000 }).toBeGreaterThan(0);
  const reload = messages().some(r => r.kind === "full-reload");
  if (target === "html" || reload) {
    await expect.poll(() => world.evaluate(() => performance.timeOrigin).catch(() => before), { timeout: 20_000 }).not.toBe(before);
  } else {
    await expect.poll(() => j.rows.slice(start).some(r => r.tab === "A-world" && r.event === "module-response" && r.path === path && r.status === 200),
      { timeout: 20_000 }).toBe(true);
  }
  await expect(world.getByTestId("connection-state")).toHaveText("已连接");
  const after = await world.evaluate(() => ({ doc: performance.timeOrigin, visibility: document.visibilityState }));
  const actual = messages().map(row => row.kind).join(",");
  j.write("node", "A-world", "trigger-observed", { target, path, oldDoc: before, doc: after.doc, visibility: after.visibility, actual });
  expect(messages().every(r => r.visibility === "hidden")).toBe(true);
  expect(after.visibility).toBe("hidden");
  if (target === "html") expect(actual).toContain("full-reload");
  return before === after.doc ? "hot-update" : "full-reload";
}

async function replay(scene: Scene) {
  const { journal: j } = scene;
  await hide(scene, "p1-switch");
  j.mark("p1-observe");
  const start = performance.now();
  for (let second = 0; second <= 360; second += 10) {
    await pause(start + second * 1000 - performance.now());
    await readSample(scene, second);
  }
  j.write("node", "A-world", "observation-end", { elapsedMs: performance.now() - start });
  j.mark("p1-return");
  await scene.world.bringToFront();
  const back = await scene.world.evaluate(() => ({ doc: performance.timeOrigin, visibility: document.visibilityState,
    connection: document.querySelector('[data-testid="connection-state"]')?.textContent ?? "",
    tile: document.querySelector('[data-testid="minimap-coords"]')?.textContent ?? "" }));
  j.write("node", "A-world", "p1-back", back);
  await pause(350);
}

async function noKeys(scene: Scene) {
  await hide(scene, "a3-switch");
  scene.journal.mark("a3-observe-start");
  const started = performance.now();
  await readSample(scene, 0);
  for (const target of ["css", "react", "html"] as const) {
    scene.journal.mark("a3-" + target);
    await touchAndObserve(scene, target);
    await pause(3000);
    await readSample(scene, (performance.now() - started) / 1000);
  }
  scene.journal.mark("a3-observe");
  for (const seconds of [30, 50, 75, 90]) {
    await pause(started + seconds * 1000 - performance.now());
    await readSample(scene, (performance.now() - started) / 1000);
  }
  scene.journal.write("node", "A-world", "observation-end", { elapsedMs: performance.now() - started });
}

async function controlKey(world: Page, journal: Journal, index: number) {
  if (map.kind !== "ok") throw new Error(map.reason);
  const grid = map.grid;
  const doc = await world.evaluate(() => performance.timeOrigin);
  const position = () => journal.rows.filter(row => row.source === "page" && row.tab === "A-world" &&
    row.doc === doc && (row.kind === "Status" || row.kind === "Correction")).at(-1);
  await expect.poll(() => Boolean(position()), { message: "正控须收到当前文档的服务端格位" }).toBe(true);
  const occupied = await world.evaluate(() => [window.movementDiagnostic.peerX, window.movementDiagnostic.peerY]);
  const latest = position();
  const x = latest?.x, y = latest?.y;
  if (typeof x !== "number" || typeof y !== "number") throw new Error("正控缺少服务端格位");
  const candidates = (index % 2 === 0 ? ["d", "a", "w", "s"] : ["a", "d", "s", "w"]) as (keyof typeof keys)[];
  for (const distance of [2, 1]) {
    const key = candidates.find(key => {
      for (let step = 1; step <= distance; step++) {
        const tile = { x: x + step * keys[key].x, y: y + step * keys[key].y };
        const terrain = terrainAt(grid, tile);
        if (!terrain || !walkableTerrain[terrain] || (tile.x === occupied[0] && tile.y === occupied[1])) return false;
      }
      return true;
    });
    if (key) return key;
  }
  throw new Error("正控未找到相邻可行走空格");
}

async function stopMatrix(scene: Scene, stage: string) {
  const { world, keep, journal: j } = scene;
  for (const [i, stop] of ["keyup", "focusin", "blur", "visibilitychange"].entries()) {
    await world.bringToFront();
    await expect.poll(() => world.evaluate(() => document.visibilityState)).toBe("visible");
    const key = await controlKey(world, j, i);
    // Only this positive control creates an empty focus target. The actual game handlers remain installed.
    if (stop === "focusin" || stop === "blur") {
      await world.evaluate(kind => {
        const target = document.createElement(kind === "focusin" ? "input" : "iframe");
        target.id = "movement-diagnostic-focus";
        target.tabIndex = 0;
        document.body.append(target);
      }, stop);
    }
    j.mark("control-" + stage + "-" + stop);
    const begin = j.rows.length;
    const game = () => j.rows.slice(begin).filter(r => r.tab === "A-world" && r.source === "page");
    const walks = () => game().filter(sentWalk);
    try {
      await world.keyboard.down(key);
      await expect.poll(() => walks().length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      let move: Move | undefined;
      await expect.poll(() => {
        const frames = j.rows.filter(r => r.tab === "A-world" && r.event === "frame");
        const verified = corroboratedWalks(frames.filter(r => r.source === "page"), frames.filter(r => r.source === "cdp"));
        move = walks().map(walk => verified.get(walk.seq)).find(Boolean);
        return Boolean(move);
      }, { message: "正控按键必须触发实际服务端格位变化，且 page/CDP 一致" }).toBe(true);
      j.write("node", "A-world", "control-moved", { stop, dir: keys[key].dir,
        fromX: move!.from.x ?? null, fromY: move!.from.y ?? null,
        toX: move!.to.x ?? null, toY: move!.to.y ?? null, statusSeq: move!.to.seq });
      const boundary = j.write("node", "A-world", "stop-request", { stop });
      if (stop === "keyup") await world.keyboard.up(key);
      else if (stop === "visibilitychange") await keep.bringToFront();
      else if (stop === "focusin") await world.locator("#movement-diagnostic-focus").focus();
      else await world.evaluate(() => (document.querySelector("#movement-diagnostic-focus") as HTMLIFrameElement).contentWindow!.focus());
      const observed = () => game().find(r => r.seq > boundary.seq && r.event === stop
        && (stop !== "visibilitychange" || r.visibility === "hidden") && (stop !== "focusin" || r.editable === true));
      await expect.poll(() => Boolean(observed())).toBe(true);
      const stopped = observed()!;
      await pause(650);
      if (stop === "visibilitychange") await world.bringToFront();
      // Record any last request separately from sustained input after focus returns.
      await pause(450);
      const settled = j.write("node", "A-world", "settled", { stop });
      await pause(650);
      const later = walks().filter(r => r.seq > stopped.seq);
      const sustained = later.filter(r => r.seq > settled.seq);
      j.write("node", "A-world", "stop-result", { stop, stopSeq: stopped.seq, tailWalks: later.length, sustainedWalks: sustained.length,
        stopVisibility: stopped.visibility ?? "unknown", editable: stopped.editable === true });
      expect(later.length, "停止后最多一次尾部 Walk").toBeLessThanOrEqual(1);
      expect(sustained).toHaveLength(0);
    } finally {
      if (!world.isClosed()) {
        await world.keyboard.up(key);
        await world.evaluate(() => document.querySelector("#movement-diagnostic-focus")?.remove());
      }
    }
  }
}
async function controls(scene: Scene) {
  await stopMatrix(scene, "baseline");
  if (scene.journal.mode === "dev") {
    for (const target of ["css", "react", "html"] as const) {
      await hide(scene, "control-trigger-" + target);
      const actual = await touchAndObserve(scene, target);
      if (target !== "css") await stopMatrix(scene, target + "-" + actual);
    }
  } else {
    await hide(scene, "control-prod-reload");
    const before = await scene.world.evaluate(() => performance.timeOrigin);
    await scene.world.reload({ waitUntil: "domcontentloaded" });
    await expect(scene.world.getByTestId("connection-state")).toHaveText("已连接");
    const after = await scene.world.evaluate(() => ({ doc: performance.timeOrigin, visibility: document.visibilityState }));
    scene.journal.write("node", "A-world", "explicit-production-reload", { oldDoc: before, ...after });
    expect(after.doc).not.toBe(before);
    expect(after.visibility).toBe("hidden");
    await stopMatrix(scene, "after-reload");
  }
}
async function diagnostic(kind: "A1/A2" | "A3" | "Control", browser: Browser, baseURL: string | undefined, info: TestInfo) {
  test.setTimeout(kind === "A1/A2" ? 465_000 : 220_000);
  const mode = process.env.AHC_DIAG_MODE;
  if (!baseURL || mode !== "dev" && mode !== "prod" || kind === "A3" && mode !== "dev") throw new Error("需要正确的 AHC_DIAG_MODE 和 Vite baseURL");
  const j = new Journal(process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("movement"), new URL(baseURL).origin, mode);
  const attempt = Number(process.env.AHC_DIAG_ATTEMPT ?? "1");
  j.write("node", "-", "start", { mode, kind, attempt });
  const owner = new NativePlayer();
  let b: BrowserContext | undefined;
  let complete = false, reproduced = false, hiddenSamples = 0;
  try {
    const a = await owner.launch();
    b = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const scene = await setup(a, browser, b, j);
    if (kind === "A1/A2") await replay(scene);
    else if (kind === "A3") await noKeys(scene);
    else await controls(scene);
    const counts = analysis(j);
    const samples = j.rows.filter(r => r.tab === "A-world" && r.event === "sample");
    hiddenSamples = samples.filter(r => r.visibility === "hidden").length;
    const missingWire = j.rows.some(r => r.event === "instrumentation-lost");
    expect(missingWire).toBe(false);
    expect(j.rows.some(r => r.tab === "A-world" && r.source === "cdp" && r.kind === "Status")).toBe(true);
    expect(counts.keepSockets).toBe(0);
    expect(counts.transportWalks).toBe(counts.walks);
    if (kind !== "Control") {
      expect(counts.gameKeyEvents).toBe(0);
      expect(counts.teleports).toBe(0);
      reproduced = counts.repeated && !counts.contaminated && counts.windowStartSeq !== null && counts.windowEndSeq !== null;
      if (!reproduced) {
        expect(counts.windowWalks, "存在未经隐藏状态和服务端确认归因的移动帧").toBe(0);
        expect(samples.every(r => r.connection === "已连接" && r.tile === samples[0]?.tile)).toBe(true);
        expect(j.rows.filter(r => r.source === "node" && r.tab === "B-world" && r.event === "sample").every(r => r.hasPeer === true)).toBe(true);
        expect(samples.length).toBeGreaterThan(0);
        expect(hiddenSamples).toBe(samples.length);
        const during = j.rows.filter(r => kind === "A1/A2" ? r.phase === "p1-observe" : String(r.phase).startsWith("a3-") && r.phase !== "a3-switch");
        expect(during.some(r => r.tab === "A-world" && r.source === "page" && r.event === "visibilitychange" && r.visibility !== "hidden")).toBe(false);
        expect(during.some(r => r.tab.startsWith("A-extra-") && (r.event === "document" || r.event === "socket-created"))).toBe(false);
      }
      if (kind === "A1/A2") expect(samples).toHaveLength(37);
    } else {
      expect(counts.walks).toBeGreaterThan(0);
    }
    complete = true;
  } finally {
    const observed = analysis(j);
    const samples = j.rows.filter(r => r.tab === "A-world" && r.event === "sample");
    hiddenSamples = samples.filter(r => r.visibility === "hidden").length;
    j.mark("teardown");
    try { try { await b?.close(); } finally { await owner.close(); } }
    finally {
      const summary = { kind, mode, attempt, complete, reproduced, samples: samples.length, hiddenSamples, ...observed };
      appendFileSync(join(j.folder, "r1-diag-summary.jsonl"), JSON.stringify(summary) + "\n");
      console.log("movement diagnostic", JSON.stringify(summary));
    }
  }
}
test("A1/A2 replay the original hidden P1 window", async ({ browser, baseURL }, info) => diagnostic("A1/A2", browser, baseURL, info));
test("A3 watcher hot updates and full reload of a hidden world without keys", async ({ browser, baseURL }, info) => diagnostic("A3", browser, baseURL, info));
test("Control ordinary movement and stop conditions", async ({ browser, baseURL }, info) => diagnostic("Control", browser, baseURL, info));
