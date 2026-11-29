import { test as base, expect, type BrowserContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { ActorSchema, ServerFrameSchema, type ServerFrame } from "../src/infrastructure/contract";

const throttleFlags = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

type EventKind = "open" | "close" | "error" | "frame";
declare global {
  interface Window { noteWorldEvent: (kind: EventKind, value: string) => Promise<void> }
}

type Received = { at: number; frame: ServerFrame };
type Timeline = { kind: string; first: number; last: number; count: number };
type Scenario = {
  context: (authenticated?: boolean) => Promise<{ context: BrowserContext; id: string }>;
  connect: (context: BrowserContext, label: string) => ReturnType<typeof openSocket>;
  note: (message: string) => void;
};

async function openSocket(context: BrowserContext, label: string, logs: string[]) {
  const page = await context.newPage();
  // An ordinary same-origin page. The probe owns this socket even after the world UI gains its own socket.
  await page.goto("/login");
  const records: Received[] = [];
  const timeline: Timeline[] = [];
  const invalid: string[] = [];
  let closed = false;
  let opened = false;
  let errored = false;
  let pings = 0;
  let pongs = 0;
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  const sockets = new Set<string>();
  cdp.on("Network.webSocketCreated", ({ requestId, url }) => {
    if (new URL(url).pathname === "/ws") sockets.add(requestId);
  });
  cdp.on("Network.webSocketFrameReceived", ({ requestId, response }) => {
    if (sockets.has(requestId) && response.opcode === 9) pings++;
  });
  cdp.on("Network.webSocketFrameSent", ({ requestId, response }) => {
    if (sockets.has(requestId) && response.opcode === 10) pongs++;
  });

  const start = performance.now();
  function record(kind: string, at: number) {
    const last = timeline.at(-1);
    if (last && last.kind === kind) {
      last.last = at;
      last.count++;
    } else timeline.push({ kind, first: at, last: at, count: 1 });
  }
  await page.exposeFunction("noteWorldEvent", (kind: EventKind, value: string) => {
    const at = performance.now();
    if (kind === "frame") {
      try {
        const frame = ServerFrameSchema.parse(JSON.parse(value));
        records.push({ at, frame });
        record(frame.kind, at);
      } catch {
        invalid.push("服务端文本不符合冻结的 ServerFrame 契约");
      }
    } else {
      if (kind === "close") closed = true;
      if (kind === "open") opened = true;
      if (kind === "error") errored = true;
      record(kind === "close" ? "close(" + value + ")" : kind, at);
    }
  });
  const socket = await page.evaluateHandle(() => {
    const ws = new WebSocket(location.origin.replace("http", "ws") + "/ws");
    ws.onopen = () => { void window.noteWorldEvent("open", ""); };
    ws.onclose = e => { void window.noteWorldEvent("close", String(e.code)); };
    ws.onerror = () => { void window.noteWorldEvent("error", ""); };
    ws.onmessage = e => { void window.noteWorldEvent("frame", e.data); };
    return ws;
  });
  // Wire data stays in memory. Evidence contains only kinds, counts, times and browser-visible control opcodes.
  page.once("close", () => {
    const offset = (at: number) => Math.round(at - start);
    logs.push(label + " /ws  " + timeline.map(t => t.count === 1
      ? t.kind + "@" + offset(t.first)
      : t.kind + "×" + t.count + "@" + offset(t.first) + ".." + offset(t.last)).join(" → "));
    logs.push(label + " CDP protocol Ping received=" + pings + ", Pong sent=" + pongs);
  });
  async function sees(predicate: (frame: ServerFrame) => boolean, since = 0, timeout = 8_000) {
    const match = () => records.find(item => item.at >= since && predicate(item.frame));
    await expect.poll(() => Boolean(match()), { timeout, message: label + " 应收到预期帧" }).toBe(true);
    return match()!;
  }
  return { page, socket, sees, records, invalid, opened: () => opened, closed: () => closed, errored: () => errored };
}

const test = base.extend<{ scenario: Scenario }>({
  scenario: async ({ browser, baseURL }, use, info) => {
    const contexts: BrowserContext[] = [];
    const invalidFrames: string[][] = [];
    const logs = [info.title + " | " + new Date().toISOString() + " | Chromium " + browser.version()
      + " headless; proxy=" + baseURL + "; time offsets in ms; removed " + throttleFlags.join(" ")];
    try {
      await use({
        context: async (authenticated = true) => {
          const context = await browser.newContext({ baseURL });
          contexts.push(context);
          if (!authenticated) return { context, id: "" };
          const handle = "ws_" + randomBytes(6).toString("hex");
          const result = await context.request.post("/api/v1/identity/register", {
            headers: { "X-AHC-CSRF": "1" },
            data: { handle, email: handle + "@example.invalid", password: randomUUID() },
          });
          expect(result.status()).toBe(200);
          return { context, id: ActorSchema.parse(await result.json()).account.id };
        },
        connect: async (context, label) => {
          const probe = await openSocket(context, label, logs);
          invalidFrames.push(probe.invalid);
          return probe;
        },
        note: message => logs.push(message),
      });
    } finally {
      for (const context of contexts) await context.close();
      const folder = process.env.AHC_E2E_EVIDENCE_DIR;
      const name = "r1-ws-frames.txt";
      // One append per scenario, including when independent browser workers finish together.
      appendFileSync(folder ? join(folder, name) : info.outputPath(name), logs.join("\n") + "\n\n", "utf8");
      expect(invalidFrames.flat()).toEqual([]);
    }
  },
});

test.use({ browserName: "chromium", launchOptions: { ignoreDefaultArgs: throttleFlags } });
test.describe.configure({ mode: "parallel" });

function humanInRoster(id: string) {
  return (frame: ServerFrame) => frame.kind === "Roster"
    && frame.avatars.some(avatar => avatar.accountId === id && avatar.controller.kind === "Human");
}

test("B1 匿名页的 WebSocket 握手失败且未收到任何帧", async ({ scenario }) => {
  const guest = await scenario.context(false);
  const tab = await scenario.connect(guest.context, "guest");
  await expect.poll(tab.closed).toBe(true);
  expect(tab.errored()).toBe(true);
  expect(tab.opened()).toBe(false);
  expect(tab.records).toHaveLength(0);
});

test("B2 同账号的两个标签页接收初始角色并接管", async ({ scenario }) => {
  const a = await scenario.context();
  const first = await scenario.connect(a.context, "first");
  await first.sees(f => f.kind === "Welcome" && f.role === "Pilot");
  const second = await scenario.connect(a.context, "second");
  await second.sees(f => f.kind === "Welcome" && f.role === "Occupied");
  const sent = performance.now();
  await second.socket.evaluate(ws => { ws.send(JSON.stringify({ kind: "TakeOver" })); });
  await first.sees(f => f.kind === "RoleChanged" && f.role === "Occupied", sent);
  await second.sees(f => f.kind === "RoleChanged" && f.role === "Pilot", sent);
});

test("B3 在出生地附近的两个账号能看到对方的人类角色", async ({ scenario }) => {
  const a = await scenario.context();
  const b = await scenario.context();
  const first = await scenario.connect(a.context, "A");
  const second = await scenario.connect(b.context, "B");
  await first.sees(humanInRoster(b.id));
  await second.sees(humanInRoster(a.id));
});

async function watchDeparture(scenario: Scenario) {
  const a = await scenario.context();
  const b = await scenario.context();
  const leaving = await scenario.connect(a.context, "A");
  const observer = await scenario.connect(b.context, "B");
  const containsA = humanInRoster(a.id);
  await observer.sees(containsA);
  const closedAt = performance.now(); // Earliest possible server-side disconnect.
  await leaving.page.close();
  return { a, observer, closedAt, containsA };
}

test("B4 宽限期内角色可见，真实 90 秒到期后收到 Gone 并从 Roster 消失", async ({ scenario }) => {
  test.setTimeout(130_000);
  const { a, observer, closedAt, containsA } = await watchDeparture(scenario);
  const gone = await observer.sees(f => f.kind === "Gone" && f.account === a.id, closedAt, 105_000);
  expect(gone.at - closedAt).toBeGreaterThanOrEqual(90_000);
  const early = observer.records.filter(r =>
    r.frame.kind === "Roster" && r.at >= closedAt && r.at < closedAt + 90_000);
  expect(early.every(r => containsA(r.frame))).toBe(true);
  expect(early.at(-1)!.at - closedAt).toBeGreaterThan(87_000);
  await observer.sees(f => f.kind === "Roster" && !containsA(f), gone.at);
  expect(observer.closed()).toBe(false);
  scenario.note("B4 continuous idle observer; " + early.length + " grace rosters; Gone after "
    + Math.round(gone.at - closedAt) + " ms; confirmed subsequent roster without A");
});

test("B5 宽限内重新连接，原截止时间过后观察者仍未收到 Gone", async ({ scenario }) => {
  test.setTimeout(130_000);
  const { a, observer, closedAt, containsA } = await watchDeparture(scenario);
  await observer.sees(containsA, closedAt + 1_000);
  const returned = await scenario.connect(a.context, "A-reconnected");
  const welcome = await returned.sees(f => f.kind === "Welcome" && f.role === "Pilot"
    && f.gate.presence.worldPages === 1 && f.gate.presence.browserGraceUntil === undefined);
  expect(welcome.at - closedAt).toBeLessThan(30_000);
  await observer.sees(containsA, closedAt + 92_000, 102_000);
  const watched = observer.records.filter(r => r.at >= closedAt);
  expect(watched.some(r => r.frame.kind === "Gone" && r.frame.account === a.id)).toBe(false);
  expect(watched.filter(r => r.frame.kind === "Roster").every(r => containsA(r.frame))).toBe(true);
  expect(observer.closed()).toBe(false);
  scenario.note("B5 reconnected after " + Math.round(welcome.at - closedAt)
    + " ms; no Gone(A) and A remained visible for " + Math.round(performance.now() - closedAt) + " ms");
});
