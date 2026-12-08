import { chromium, expect, test, type Browser, type BrowserContext, type CDPSession, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  ActorSchema, CircleSchema, HistorySchema, MessageSchema, NearbyCirclesSchema, ServerFrameSchema,
  type Tile, type ServerFrame,
} from "../src/infrastructure/contract";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({
  browserName: "chromium", viewport, trace: "off", video: "off", screenshot: "off",
  launchOptions: { channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded },
});

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, Math.max(0, ms)));
const utc = (at: number) => new Date(at).toISOString();
const ms = (value: number) => Math.round(value * 100) / 100;
const quietEndpoints = ["relations", "inbox", "circle/nearby", "history"] as const;
const api = {
  "GET /api/v1/social/relations": "relations",
  "GET /api/v1/chat/inbox": "inbox",
  "GET /api/v1/social/circle/nearby": "circle/nearby",
  "GET /api/v1/chat/history": "history",
  "POST /api/v1/chat/read": "read",
  "POST /api/v1/chat/send": "send",
  "POST /api/v1/social/circle/create": "circle/create",
  "POST /api/v1/social/circle/respond": "circle/respond",
} as const;
type Role = "A" | "B";
type Endpoint = typeof api[keyof typeof api];
type Request = {
  endpoint: Endpoint; id: string; at: number; conversation: string | null;
  replyAt?: number; status?: number; finishedAt?: number; failed?: boolean;
};
type Frame = { at: number; socket: number; data: ServerFrame };
type Status = Frame & { data: Extract<ServerFrame, { kind: "Status" }> };
type Socket = { number: number; closedAt?: number };
type Reading = { at: number; value: number; base: number | null; baseAt: number | null; spent: number | null; dialogClosed: boolean };
type DomRule = { name: string; selector: string; text?: string; absent?: boolean; click?: boolean };
type DomHit = { at: number };
type DomJournal = {
  arm(rule: DomRule): void; hits: Record<string, DomHit>; mp: Reading[]; sampleMp: boolean;
  visibility: { at: number; state: DocumentVisibilityState }[];
};
declare global { interface Window { relayTestDom: DomJournal } }

async function observed<T>(read: () => T | undefined | Promise<T | undefined>, reason: string, timeout = 5000): Promise<T> {
  let value: T | undefined;
  await expect.poll(async () => {
    value = await read();
    return value !== undefined;
  }, { message: reason, timeout, intervals: [15, 30, 60, 100] }).toBe(true);
  return value!;
}

class Wire {
  readonly requests: Request[] = [];
  readonly frames: Frame[] = [];
  readonly sockets = new Map<string, Socket>();
  private offset?: number;

  constructor(readonly cdp: CDPSession, origin: string) {
    const requestsById = new Map<string, Request>();
    cdp.on("Network.requestWillBeSent", event => {
      const url = new URL(event.request.url);
      this.offset ??= (event.wallTime - event.timestamp) * 1000;
      if (url.origin !== origin) return;
      const key = event.request.method + " " + url.pathname;
      if (!Object.hasOwn(api, key)) return;
      const request = {
        endpoint: api[key as keyof typeof api], id: event.requestId, at: event.wallTime * 1000,
        conversation: url.searchParams.get("conversation"),
      };
      requestsById.set(request.id, request);
      this.requests.push(request);
    });
    cdp.on("Network.responseReceived", event => {
      const request = requestsById.get(event.requestId);
      if (!request) return;
      request.status = event.response.status;
      request.replyAt = this.utcTime(event.timestamp);
    });
    cdp.on("Network.loadingFinished", event => {
      const request = requestsById.get(event.requestId);
      if (request) request.finishedAt = this.utcTime(event.timestamp);
    });
    cdp.on("Network.loadingFailed", event => {
      const request = requestsById.get(event.requestId);
      if (request) request.failed = true;
    });
    cdp.on("Network.webSocketCreated", event => {
      const url = new URL(event.url);
      if (url.host === new URL(origin).host && url.pathname === "/ws") {
        this.sockets.set(event.requestId, { number: this.sockets.size + 1 });
      }
    });
    cdp.on("Network.webSocketClosed", event => {
      const socket = this.sockets.get(event.requestId);
      if (socket) socket.closedAt = this.utcTime(event.timestamp);
    });
    cdp.on("Network.webSocketFrameReceived", event => {
      const socket = this.sockets.get(event.requestId);
      if (!socket || event.response.opcode !== 1) return;
      try {
        const frame = ServerFrameSchema.safeParse(JSON.parse(event.response.payloadData));
        if (frame.success) this.frames.push({ at: this.utcTime(event.timestamp), socket: socket.number, data: frame.data });
      } catch {
        // Ignore non-JSON frames. Their payloads are never written to evidence.
      }
    });
  }

  private utcTime(timestamp: number) {
    if (this.offset === undefined) throw new Error("CDP 缺少 monotonic 与 UTC 的对应值");
    return timestamp * 1000 + this.offset;
  }

  get statuses() {
    return this.frames.filter((frame): frame is Status => frame.data.kind === "Status");
  }

  async body(request: Request): Promise<unknown> {
    try {
      const result = await this.cdp.send("Network.getResponseBody", { requestId: request.id });
      const body = result.base64Encoded ? Buffer.from(result.body, "base64").toString("utf8") : result.body;
      return JSON.parse(body) as unknown;
    } catch {
      throw new Error("无法解析真实 HTTP 响应：" + request.endpoint);
    }
  }

  async successful(endpoint: Endpoint, from: number, conversation?: string, timeout = 5000) {
    const request = await observed(() => this.requests.find(row =>
      row.at >= from && row.endpoint === endpoint && (conversation === undefined || row.conversation === conversation) &&
      (row.finishedAt !== undefined || row.failed)), "未完成请求 " + endpoint, timeout);
    expect(request.status !== undefined && request.status >= 200 && request.status < 300, "HTTP 请求失败 " + endpoint).toBe(true);
    expect(request.replyAt, "缺少 HTTP 响应时间 " + endpoint).toBeDefined();
    expect(request.finishedAt, "缺少 HTTP 响应完成时间 " + endpoint).toBeDefined();
    return { ...request, replyAt: request.replyAt!, finishedAt: request.finishedAt! };
  }
}

class Evidence {
  readonly steps: Record<string, unknown>[] = [];
  quiet?: { start: number; end: number };
  browser?: { executable: string; version: string };
  phase = "准备";
  outcome = "FAIL";

  constructor(readonly dir: string) { mkdirSync(dir, { recursive: true }); }

  timing(name: string, from: string, start: number, to: string, end: number, limit?: number, allowEarlier = false) {
    const elapsed = end - start;
    this.steps.push({ name, from, startUtc: utc(start), to, endUtc: utc(end), elapsedMs: ms(elapsed), limitMs: limit });
    console.log(name + " " + ms(elapsed) + " ms");
    // CDP's monotonic time and the browser's DOM clock can round a simultaneous event differently.
    if (!allowEarlier) expect(elapsed, name + " 的 DOM 时间早于其触发事件").toBeGreaterThanOrEqual(-2);
    if (limit !== undefined) expect(elapsed, name + " 超过验收时限").toBeLessThanOrEqual(limit);
  }

  requests(wires: Partial<Record<Role, Wire>>) {
    return Object.fromEntries((["A", "B"] as const).map(role => {
      const requests = wires[role]?.requests ?? [];
      const timeline = requests.filter(request => quietEndpoints.some(endpoint => request.endpoint === endpoint));
      const quiet = this.quiet;
      const within = quiet ? timeline.filter(request => request.at >= quiet.start && request.at < quiet.end) : [];
      const counts = Object.fromEntries(quietEndpoints.map(endpoint => [endpoint, within.filter(row => row.endpoint === endpoint).length]));
      return [role, {
        counts,
        timeline: timeline.map(({ endpoint, at, replyAt, status, failed }) => ({
          endpoint, requestUtc: utc(at), responseUtc: replyAt === undefined ? null : utc(replyAt),
          status: status ?? null, failed: failed ?? false,
          inQuietWindow: !!quiet && at >= quiet.start && at < quiet.end,
          msFromQuietStart: quiet ? ms(at - quiet.start) : null,
        })),
      }];
    })) as Record<Role, { counts: Record<typeof quietEndpoints[number], number>; timeline: unknown[] }>;
  }

  save(wires: Partial<Record<Role, Wire>>) {
    const json = (name: string, value: unknown) =>
      writeFileSync(join(this.dir, "r1-relay-" + name + ".json"), JSON.stringify(value, null, 2) + "\n");
    json("timings", { outcome: this.outcome, lastPhase: this.phase, browser: this.browser, events: this.steps });
    const quiet = this.quiet && { startUtc: utc(this.quiet.start), endUtc: utc(this.quiet.end), durationMs: this.quiet.end - this.quiet.start };
    json("requests", { quiet, ...this.requests(wires) });
  }

  async shot(page: Page, name: "unread" | "invite" | "reconnect") {
    await page.screenshot({ path: join(this.dir, "r1-relay-" + name + ".png"), timeout: 15_000 });
  }
}

function selector(testId: string) { return '[data-testid="' + testId + '"]'; }

async function installDomJournal(page: Page, readMp: boolean) {
  await page.evaluate(async readMp => {
    let ledger: typeof import("../src/shared/stores/mpStore").getMpLedgerSnap | undefined;
    if (readMp) {
      const resource = performance.getEntriesByType("resource")
        .find(entry => new URL(entry.name).pathname === "/src/shared/stores/mpStore.ts");
      if (!resource) throw new Error("当前页面未加载 MP 账本");
      ledger = (await import(resource.name) as typeof import("../src/shared/stores/mpStore")).getMpLedgerSnap;
    }
    const clock = () => performance.timeOrigin + performance.now();
    const pending = new Map<string, DomRule>();
    const journal: DomJournal = {
      hits: {}, mp: [], sampleMp: false, visibility: [{ at: clock(), state: document.visibilityState }],
      arm(rule) {
        delete journal.hits[rule.name];
        pending.set(rule.name, rule);
        sampleRules();
      },
    };
    window.relayTestDom = journal;
    document.addEventListener("visibilitychange", () => {
      journal.visibility.push({ at: clock(), state: document.visibilityState });
    });

    function sampleRules() {
      const at = clock();
      for (const [name, rule] of pending) {
        if (rule.click) continue;
        const matches = [...document.querySelectorAll<HTMLElement>(rule.selector)];
        const hit = rule.absent ? matches.length === 0 : matches.some(element =>
          element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible" &&
          (rule.text === undefined || element.textContent?.trim() === rule.text));
        if (!hit) continue;
        journal.hits[name] = { at };
        pending.delete(name);
      }
    }

    function sampleMp() {
      if (!journal.sampleMp) return;
      const element = document.querySelector('[data-testid="mp-value"]');
      const match = /^(\d+)\s*\/\s*\d+$/.exec(element?.textContent?.trim() ?? "");
      if (!match) return;
      const current = ledger?.();
      journal.mp.push({
        at: clock(), value: Number(match[1]), base: current?.base ?? null, baseAt: current?.baseAt ?? null,
        spent: current?.spent ?? null, dialogClosed: !document.querySelector('[data-testid="circle-draw-dialog"]'),
      });
    }

    new MutationObserver(() => { sampleRules(); sampleMp(); }).observe(document, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-phase"],
    });
    document.addEventListener("click", event => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      for (const [name, rule] of pending) {
        if (!rule.click || !event.target.closest(rule.selector)) continue;
        journal.hits[name] = { at: clock() };
        pending.delete(name);
      }
    }, { capture: true });
    if (readMp) window.setInterval(sampleMp, 20); // A ledger rebase need not change the displayed integer.
  }, readMp);
}

async function arm(page: Page, ...rules: DomRule[]) {
  const stale = await page.evaluate(rules => {
    for (const rule of rules) window.relayTestDom.arm(rule);
    return rules.some(rule => window.relayTestDom.hits[rule.name] !== undefined);
  }, rules);
  expect(stale, "观测开始前目标 DOM 状态已成立").toBe(false);
}

async function hit(page: Page, name: string, timeout?: number) {
  return observed(() => page.evaluate(name => window.relayTestDom.hits[name], name), "未观察到 DOM 变化：" + name, timeout);
}

async function closeWorldSocketAndGoOffline(cdp: CDPSession, context: BrowserContext, host: string, socketId: string) {
  // Chromium needs the live network to finish the native WebSocket close handshake.
  const objectGroup = "relay-offline-test";
  let onClosed: ((event: { requestId: string }) => void) | undefined;
  let closeTimeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const prototype = await cdp.send("Runtime.evaluate", { expression: "WebSocket.prototype", objectGroup });
    if (!prototype.result.objectId) throw new Error("无法定位 Chromium WebSocket");
    const instances = await cdp.send("Runtime.queryObjects", { prototypeObjectId: prototype.result.objectId, objectGroup });
    const handshake = new Promise<void>((resolve, reject) => {
      onClosed = ({ requestId }) => { if (requestId === socketId) resolve(); };
      cdp.on("Network.webSocketClosed", onClosed);
      closeTimeout = setTimeout(() => reject(new Error("旧世界 WebSocket 未真正关闭")), 2500);
    });
    const offline = handshake.then(async () => {
      await context.setOffline(true);
      return Date.now();
    });
    const close = cdp.send("Runtime.callFunctionOn", {
      objectId: instances.objects.objectId,
      functionDeclaration: `function (host) {
        let closed = 0;
        for (const socket of this) {
          const url = new URL(socket.url);
          if (url.host !== host || url.pathname !== "/ws" || socket.readyState !== WebSocket.OPEN) continue;
          socket.close();
          closed++;
        }
        return closed;
      }`,
      arguments: [{ value: host }], returnByValue: true,
    }).then(closed => {
      expect(closed.exceptionDetails === undefined, "无法关闭 Chromium WebSocket").toBe(true);
      expect(closed.result.value, "须发起一次原生世界 WebSocket 关闭").toBe(1);
    });
    const [offlineStart] = await Promise.all([offline, close]);
    return offlineStart;
  } finally {
    clearTimeout(closeTimeout);
    if (onClosed) cdp.off("Network.webSocketClosed", onClosed);
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup });
  }
}

async function checkBrowser(browser: Browser) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { arguments: [executable, ...args] } = await cdp.send("Browser.getBrowserCommandLine");
    const fullChromium = !!executable && realpathSync(executable) === realpathSync(chromium.executablePath());
    expect(fullChromium, "需要完整 Chromium").toBe(true);
    expect(args.some(arg => /^--headless(?:=new)?$/.test(arg)), "需要无头 Chromium").toBe(true);
    expect(excluded.every(flag => !args.some(arg => arg.split("=")[0] === flag)), "应移除三个反节流参数").toBe(true);
    return { executable: basename(executable!), version: browser.version(), headless: true, excludedFlagsAbsent: true };
  } finally {
    await cdp.detach();
  }
}

async function enter(context: BrowserContext, page: Page) {
  const handle = "relay_" + randomBytes(6).toString("hex");
  const registration = await context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(registration.status()).toBe(200);
  const actor = ActorSchema.safeParse(await registration.json());
  if (!actor.success) throw new Error("注册响应不符合身份契约");
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  expect(await page.evaluate(() => [innerWidth, innerHeight, document.visibilityState])).toEqual([1440, 900, "visible"]);
  return actor.data.account.id;
}

async function showContacts(page: Page) {
  const toggle = page.getByTestId("chat-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  const contacts = page.getByTestId("chat-contacts");
  if (await contacts.getAttribute("aria-pressed") !== "true") await contacts.click();
  const back = page.getByTestId("chat-back");   // 会话在通讯录里打开时，返回才看到列表
  if (await back.isVisible()) await back.click();
  await expect(page.getByTestId("chat-contacts-view")).toBeVisible();
}

async function send(page: Page, wire: Wire, body: string) {
  await page.getByTestId("chat-input").fill(body);
  const start = Date.now();
  await page.getByTestId("chat-send").click();
  const request = await wire.successful("send", start);
  const message = MessageSchema.safeParse(await wire.body(request));
  if (!message.success || message.data.body !== body) throw new Error("本次私聊 HTTP 响应未包含发送的消息");
  return { request, message: message.data };
}

async function walk(page: Page, wire: Wire, key: "w" | "a" | "d", target: (pos: Tile) => boolean) {
  const cursor = wire.frames.length;
  await page.keyboard.down(key);
  try {
    return await observed(() => wire.frames.slice(cursor).find((frame): frame is Status =>
      frame.data.kind === "Status" && target(frame.data.self.avatar.tile)), "服务端未确认移动到 " + key.toUpperCase() + " 路段目标", 16_000);
  } finally {
    await page.keyboard.up(key);
  }
}

test("两名玩家以 Relay 同步私聊、邀请和圈，并从实际断线和视野切换恢复", async ({ browser, baseURL }, info) => {
  test.setTimeout(150_000);
  if (!baseURL) throw new Error("缺少 Vite baseURL");
  const origin = new URL(baseURL).origin;
  const evidence = new Evidence(process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("relay"));
  const wires: Partial<Record<Role, Wire>> = {};
  const contexts: BrowserContext[] = [];
  try {
    evidence.browser = await checkBrowser(browser);
    const makePlayer = async (role: Role) => {
      const context = await browser.newContext({ baseURL: origin, viewport });
      contexts.push(context);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const wire = wires[role] = new Wire(cdp, origin);
      await cdp.send("Network.enable");
      const id = await enter(context, page);
      const self = await observed(() => wire.statuses.find(frame => frame.data.self.avatar.accountId === id), "未收到该账号的真实 Status");
      const { x, y } = self.data.self.avatar.tile;
      await expect(page.getByTestId("minimap-coords")).toHaveText(`(${x}, ${y})`);
      await installDomJournal(page, role === "A");
      return { context, page, wire, id, self };
    };
    // Put A in the world before B so A cannot block B's northbound leg.
    const a = await makePlayer("A");
    const b = await makePlayer("B");
    expect(a.id !== b.id, "两个独立上下文须使用不同账号").toBe(true);
    expect(a.self.data.self.avatar.tile, "出生时不得占用同一格").not.toEqual(b.self.data.self.avatar.tile);
    for (const [player, peer] of [[a, b], [b, a]] as const) {
      const roster = await observed(() => player.wire.frames.find(frame =>
        frame.socket === player.self.socket && frame.data.kind === "Roster" &&
        frame.data.avatars.some(avatar => avatar.accountId === peer.id &&
          avatar.tile.x === peer.self.data.self.avatar.tile.x && avatar.tile.y === peer.self.data.self.avatar.tile.y)),
      "真实 Roster 未在服务端给定的格位看到对方");
      await expect(player.page.locator(selector("visible-avatar") + `[data-account="${peer.id}"][data-self="false"]`)).toHaveCount(1);
      evidence.steps.push({ name: "准备 双方初始位置及可见性", account: player.id, tile: player.self.data.self.avatar.tile,
        statusUtc: utc(player.self.at), peer: peer.id, peerTile: peer.self.data.self.avatar.tile, rosterUtc: utc(roster.at) });
    }
    const aFriend = a.page.getByTestId("friend-row");
    const bFriend = b.page.getByTestId("friend-row");
    const friendButton = selector("friend-row") + " " + selector("friend-open");
    await a.page.getByTestId("acquaint-button").click();
    const target = a.page.getByTestId("acquaint-target");
    await expect(target).toHaveCount(1);
    expect(await target.getAttribute("data-account") === b.id, "搭话目标须为 B").toBe(true);
    await target.getByTestId("acquaint-send").click();
    const acquaintance = b.page.locator(selector("invitation-prompt") + '[data-subject="Acquaint"]');
    await expect(acquaintance).toBeVisible();
    expect(await acquaintance.getAttribute("data-from") === a.id, "搭话邀请须来自 A").toBe(true);
    await acquaintance.getByTestId("invitation-accept").click();
    await a.page.keyboard.press("Escape");
    await Promise.all([showContacts(a.page), showContacts(b.page)]);
    for (const [row, peer] of [[aFriend, b.id], [bFriend, a.id]] as const) {
      await expect(row).toHaveAttribute("data-tier", "temporary");
      expect(await row.getAttribute("data-account") === peer, "临时好友须为对方").toBe(true);
    }

    evidence.phase = "① 安静窗口";
    const unread = bFriend.getByTestId("friend-unread");
    const friendBaseline = (await unread.count()) === 0 ? 0 : Number((await unread.innerText()).slice(1));
    expect(Number.isInteger(friendBaseline) && friendBaseline >= 0, "B 初始好友未读须为非负整数").toBe(true);
    await a.page.locator(friendButton).click();
    await b.page.getByTestId("chat-toggle").click();
    await expect(a.page.getByTestId("chat-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(a.page.getByTestId("message").first().getByTestId("message-label")).toHaveText("系统");
    await expect(a.page.getByTestId("chat-input")).toBeEnabled();
    await expect(b.page.getByTestId("chat-toggle")).toHaveAttribute("aria-expanded", "false");
    for (const p of [a, b]) expect(await p.page.evaluate(() => document.visibilityState)).toBe("visible");
    const quietStart = Date.now();
    evidence.quiet = { start: quietStart, end: quietStart + 30_000 };
    await delay(evidence.quiet.end - Date.now());
    for (const p of [a, b]) {
      const continuouslyVisible = await p.page.evaluate(({ start, end }) => document.visibilityState === "visible" &&
        !window.relayTestDom.visibility.some(({ at, state }) => at >= start && at < end && state !== "visible"), evidence.quiet);
      expect(continuouslyVisible, "安静窗口内两端须保持可见，以实际运行兜底轮询").toBe(true);
    }
    const quiet = evidence.requests(wires);
    console.log("① 30 秒请求数 " + JSON.stringify({ A: quiet.A.counts, B: quiet.B.counts }));
    for (const endpoint of quietEndpoints) expect(quiet.A.counts[endpoint], "A 安静窗口 " + endpoint).toBeLessThanOrEqual(2);

    evidence.phase = "② 私聊";
    const unreadTotal = b.page.getByTestId("chat-unread-total");
    const baseline = Number(await unreadTotal.innerText());
    expect(Number.isInteger(baseline) && baseline >= friendBaseline, "B 的总未读须涵盖好友未读").toBe(true);
    const firstText = "验收私聊问候";
    const unreadSelector = selector("chat-unread-total");
    await arm(b.page, { name: "unread", selector: unreadSelector, text: String(baseline + 1) });
    const sent = await send(a.page, a.wire, firstText);
    const direct = sent.message.conversation;
    const posted = await observed(() => b.wire.frames.find(({ data }) =>
      data.kind === "Relay" && data.event.kind === "Chat" && data.event.event.kind === "Posted" &&
      data.event.event.message.conversation === direct && data.event.event.message.seq === sent.message.seq &&
      data.event.event.audience.includes(b.id)), "B 未收到该私聊的 Posted Relay");
    const unreadHit = await hit(b.page, "unread");
    evidence.steps.push({ name: "② 聊天收起时未读计数", before: baseline, after: baseline + 1, seq: sent.message.seq });
    evidence.timing("② 私聊未读", "B WS Posted", posted.at, "B chat-unread-total +1", unreadHit.at, 1000);
    evidence.timing("② 私聊 HTTP 到未读", "A HTTP send", sent.request.replyAt, "B chat-unread-total +1", unreadHit.at, 1000, true);
    await expect(b.page.getByTestId("chat-toggle")).toHaveAttribute("aria-expanded", "false");
    await evidence.shot(b.page, "unread");
    await showContacts(b.page);
    await expect(unread).toHaveText("✉" + (friendBaseline + 1));
    await arm(b.page,
      { name: "open direct", selector: friendButton, click: true },
      { name: "first message", selector: selector("message-body"), text: firstText },
      { name: "unread cleared", selector: unreadSelector, text: String(baseline - friendBaseline) });
    await b.page.locator(friendButton).click();
    const opened = await hit(b.page, "open direct");
    const history = await b.wire.successful("history", opened.at - 2, direct);
    const firstMessage = await hit(b.page, "first message");
    const cleared = await hit(b.page, "unread cleared");
    const read = await b.wire.successful("read", opened.at - 2);
    evidence.timing("② 打开后显示", "B HTTP history", history.replyAt, "B message-body", firstMessage.at, 1000);
    evidence.timing("② 打开会话到消息", "B 会话按钮真实点击", opened.at, "B message-body", firstMessage.at, 1000);
    evidence.timing("② 已读后清零", "B HTTP read", read.replyAt, "B chat-unread-total 恢复基线", cleared.at, 1000);
    evidence.timing("② 打开会话到清零", "B 会话按钮真实点击", opened.at, "B chat-unread-total 恢复基线", cleared.at, 1000);
    await showContacts(b.page);
    await expect(unread).toHaveCount(0);
    await b.page.locator(friendButton).click();

    evidence.phase = "③ 邀请和 MP";
    const inviteSelector = selector("invitation-prompt") + '[data-subject="ToCircle"]';
    await a.page.getByTestId("circle-draw").click();
    const dialog = a.page.getByTestId("circle-draw-dialog");
    const circleName = "接力测试圈";
    await dialog.getByTestId("circle-name-input").fill(circleName);
    const mpBefore = Number((await a.page.getByTestId("mp-value").innerText()).split("/")[0]);
    await a.page.evaluate(() => { window.relayTestDom.sampleMp = true; });
    await arm(b.page, { name: "circle invite", selector: inviteSelector });
    const beforeCreate = Date.now();
    await dialog.getByTestId("circle-draw-confirm").click();
    const created = await a.wire.successful("circle/create", beforeCreate);
    const circleResult = CircleSchema.safeParse(await a.wire.body(created));
    if (!circleResult.success) throw new Error("画圈响应不符合圈契约");
    const circle = circleResult.data;
    expect(circle.name === circleName && circle.creator === a.id && circle.phase.kind === "Proposed", "画圈响应与本次操作不符").toBe(true);
    const invite = b.page.locator(inviteSelector);
    const marker = (page: Page) => page.getByTestId("visible-circle");
    expect(await invite.getAttribute("data-circle") === circle.id, "邀请必须对应新建的圈").toBe(true);
    const invitation = await observed(() => b.wire.frames.find(({ data }) => {
      if (data.kind !== "Relay" || data.event.kind !== "Social" || data.event.event.kind !== "InvitationSent") return false;
      const inv = data.event.event.invitation;
      return inv.from === a.id && inv.to === b.id && inv.subject.kind === "ToCircle" && inv.subject.circle === circle.id;
    }), "B 未收到该圈的 InvitationSent Relay");
    const invitationHit = await hit(b.page, "circle invite");
    evidence.timing("③ 画圈邀请", "B WS InvitationSent", invitation.at, "B ToCircle prompt", invitationHit.at, 1000);
    evidence.timing("③ 画圈 HTTP 到邀请", "A HTTP circle/create", created.replyAt, "B ToCircle prompt", invitationHit.at, 1000, true);
    await evidence.shot(b.page, "invite");

    const welcome = a.wire.frames.find(frame => frame.data.kind === "Welcome")?.data;
    if (welcome?.kind !== "Welcome") throw new Error("A 尚未收到 Welcome 规则");
    const status = await observed(() => a.wire.statuses.find(frame => frame.at >= created.at &&
      frame.data.self.mp < mpBefore - welcome.info.rules.circleCreateCost / 2), "A 未收到画圈扣费后的 Status");
    const serverMp = status.data.self.mp;
    const isRebased = (sample: Reading) => sample.base === serverMp && sample.spent === 0 &&
      sample.baseAt !== null && sample.baseAt >= status.at - 2;
    try {
      const calibrated = await observed(async () => {
        const samples = await a.page.evaluate(() => window.relayTestDom.mp);
        return samples.find(sample => sample.at >= created.finishedAt - 2 && sample.dialogClosed && sample.value < mpBefore &&
          isRebased(sample) && Math.abs(sample.value - Math.floor(serverMp)) <= 1);
      }, "画圈后未观察到已完成 HTTP 成功处理且以真实 Status 校准的 HUD");
      evidence.timing("③ Status 校准 HUD", "A WS Status", status.at, "A mp-value 校准", calibrated.at, 1000);
      evidence.timing("③ HTTP 成功后校准 HUD", "A HTTP circle/create", created.replyAt, "A mp-value 校准", calibrated.at, 1000);
      const later = await observed(async () => {
        const samples = await a.page.evaluate(() => window.relayTestDom.mp);
        return samples.find(sample => sample.at >= calibrated.at + 100);
      }, "未完成画圈成功回调后的 MP 复核");
      expect(isRebased(later), "HTTP 成功回调后 HUD 应保有 Status 基线且不重复扣费").toBe(true);
    } finally {
      const samples = await a.page.evaluate(() => {
        window.relayTestDom.sampleMp = false;
        return window.relayTestDom.mp;
      });
      const transitions = samples.filter((sample, index) => {
        const before = samples[index - 1];
        return !before || sample.base !== before.base || sample.spent !== before.spent || sample.dialogClosed !== before.dialogClosed;
      }).map(({ at, base, spent, value, dialogClosed }) => ({ utc: utc(at), hud: value, base, spent, dialogClosed }));
      evidence.steps.push({ name: "③ MP 扣费观测", before: mpBefore, statusMp: serverMp, statusUtc: utc(status.at),
        httpResponseUtc: utc(created.replyAt), httpCompletedUtc: utc(created.finishedAt), transitions });
    }

    evidence.phase = "④ 圈变化";
    await showContacts(a.page);
    const forming = '[data-phase="Forming"]';
    await arm(a.page, { name: "row forming", selector: selector("circle-row") + forming },
      { name: "A marker forming", selector: selector("visible-circle") + forming });
    await arm(b.page, { name: "B marker forming", selector: selector("visible-circle") + forming });
    const beforeAccept = Date.now();
    await invite.getByTestId("invitation-accept").click();
    const accepted = await b.wire.successful("circle/respond", beforeAccept);
    const acceptedCircle = CircleSchema.safeParse(await b.wire.body(accepted));
    expect(acceptedCircle.success && acceptedCircle.data.id === circle.id &&
      acceptedCircle.data.phase.kind === "Forming" && acceptedCircle.data.members.includes(b.id), "接受后应形成同一个圈").toBe(true);
    const changed = (wire: Wire) => observed(() => wire.frames.find(({ data }) =>
      data.kind === "Relay" && data.event.kind === "Social" && data.event.event.kind === "CircleChanged" &&
      data.event.event.circle.id === circle.id && data.event.event.circle.phase.kind === "Forming"), "未收到接受后的 CircleChanged Relay");
    const [aChanged, bChanged, rowForming, aMarker, bMarker] = await Promise.all([
      changed(a.wire), changed(b.wire), hit(a.page, "row forming"), hit(a.page, "A marker forming"), hit(b.page, "B marker forming"),
    ]);
    evidence.timing("④ A 圈列表 Forming", "A WS CircleChanged", aChanged.at, "A circle-row Forming", rowForming.at, 1000);
    evidence.timing("④ 接受 HTTP 到 A 圈列表", "B HTTP circle/respond", accepted.replyAt, "A circle-row Forming", rowForming.at, 1000, true);
    evidence.timing("④ A 可见圈同步", "A WS CircleChanged", aChanged.at, "A visible-circle Forming", aMarker.at, 1000);
    evidence.timing("④ B 可见圈同步", "B WS CircleChanged", bChanged.at, "B visible-circle Forming", bMarker.at, 1000);
    evidence.timing("④ 接受到双端地图同步", "B HTTP circle/respond", accepted.replyAt, "A、B visible-circle Forming",
      Math.max(aMarker.at, bMarker.at), 1000, true);
    for (const p of [a, b]) {
      expect(await marker(p.page).getAttribute("data-circle") === circle.id, "双端的地图标记须为同一个圈").toBe(true);
    }

    evidence.phase = "⑤ 实际离线与重连";
    await a.page.locator(friendButton).click();
    const session = b.wire.frames.filter(frame => frame.data.kind === "Welcome").at(-1);
    if (!session) throw new Error("无法定位 B 当前的世界 WebSocket");
    const currentSocket = [...b.wire.sockets].find(([, socket]) => socket.number === session.socket);
    if (!currentSocket) throw new Error("缺少当前世界 WebSocket 的 CDP 记录");
    const [socketId, socket] = currentSocket;
    expect(socket.closedAt, "断网前旧世界 WebSocket 须保持打开").toBeUndefined();
    expect(await b.page.evaluate(() => navigator.onLine)).toBe(true);
    const missedText = "验收离线私聊";
    await arm(b.page, { name: "disconnected", selector: selector("connection-state"), text: "重连中" },
      { name: "missed message", selector: selector("message-body"), text: missedText });
    const frameCursor = b.wire.frames.length;
    let offlineStart: number;
    let restored: number;
    let offlineSent: Awaited<ReturnType<typeof send>>;
    try {
      offlineStart = await closeWorldSocketAndGoOffline(b.wire.cdp, b.context, new URL(origin).host, socketId);
      const closedAt = socket.closedAt;
      if (closedAt === undefined) throw new Error("缺少原生世界 WebSocket 的关闭时间");
      expect(await b.page.evaluate(() => navigator.onLine)).toBe(false);
      expect(await b.page.evaluate(async () => {
        try { await fetch("/api/v1/world/info", { cache: "no-store" }); return false; } catch { return true; }
      }), "B 离线时真实 HTTP 必须失败").toBe(true);
      const disconnected = await hit(b.page, "disconnected");
      evidence.steps.push({ name: "⑤ 旧连接关闭", offlineStartUtc: utc(offlineStart), socketClosedUtc: utc(closedAt),
        browserNativeClose: true, disconnectedDomUtc: utc(disconnected.at), offlineHttpFailed: true });
      await arm(b.page, { name: "reconnected", selector: selector("connection-state"), text: "已连接" });
      offlineSent = await send(a.page, a.wire, missedText);
      expect(offlineSent.message.conversation === direct, "离线窗口的私聊须发送到 A–B 会话").toBe(true);
      expect(offlineSent.request.at).toBeGreaterThanOrEqual(offlineStart);
      const offlineEnd = offlineStart + 10_000;
      expect(offlineSent.request.finishedAt).toBeLessThan(offlineEnd);
      expect(await b.page.evaluate(() => navigator.onLine)).toBe(false);
      await delay(offlineEnd - Date.now());
      expect(await b.page.evaluate(() => navigator.onLine)).toBe(false);
      expect(await b.page.evaluate(() => window.relayTestDom.hits["missed message"] !== undefined),
        "B 在离线窗口内不能显示该私聊").toBe(false);
    } finally {
      restored = Date.now();
      await b.context.setOffline(false);
    }
    expect(restored - offlineStart).toBeGreaterThanOrEqual(10_000);
    const reconnected = await observed(() => b.wire.frames.find(frame => frame.at >= restored - 2 &&
      frame.socket !== session.socket && frame.data.kind === "Welcome"), "B 恢复在线后未收到新的 Welcome", 20_000);
    const offlineFrames = b.wire.frames.slice(frameCursor).filter(frame => frame.at < restored);
    expect(offlineFrames.some(({ data }) => data.kind === "Welcome"), "B 在离线窗口内不能收到 Welcome").toBe(false);
    const connected = await hit(b.page, "reconnected");
    const recovered = await hit(b.page, "missed message");
    expect(recovered.at, "B 须在恢复网络后才显示该私聊").toBeGreaterThanOrEqual(restored);
    const newHistory = await b.wire.successful("history", reconnected.at - 2, direct);
    const body = HistorySchema.safeParse(await b.wire.body(newHistory));
    const missedSeq = offlineSent.message.seq;
    expect(body.success && body.data.some(message => message.seq === missedSeq && message.body === missedText),
      "断线期间发送的消息须出现在 B 的重连 history 响应").toBe(true);
    const matchingPosted = ({ data }: Frame) =>
      data.kind === "Relay" && data.event.kind === "Chat" && data.event.event.kind === "Posted" &&
      data.event.event.message.conversation === direct && data.event.event.message.seq === missedSeq;
    expect(offlineFrames.some(matchingPosted), "B 在离线窗口内不能收到该私聊的 Posted Relay").toBe(false);
    expect(b.wire.frames.some(matchingPosted), "B 不能通过该消息的 Posted Relay 恢复").toBe(false);
    evidence.steps.push({
      name: "⑤ 离线消息", offlineMs: restored - offlineStart, restoredUtc: utc(restored),
      postRequestUtc: utc(offlineSent.request.at), postHttpUtc: utc(offlineSent.request.replyAt),
      historyRequestUtc: utc(newHistory.at), seq: missedSeq,
      oldSocket: session.socket, newSocket: reconnected.socket, recoveredViaHistory: true, postedRelayReceived: false,
      offlineWelcomeReceived: false, offlineMessageDisplayed: false,
    });
    evidence.timing("⑤ WS 重连恢复", "B 新 WS Welcome", reconnected.at, "B message-body", recovered.at, 3000);
    evidence.timing("⑤ 连接标记到消息", "B 已连接 DOM", connected.at, "B message-body", recovered.at, 3000);
    evidence.timing("⑤ history 响应到消息", "B HTTP history", newHistory.replyAt, "B message-body", recovered.at, 3000);
    await evidence.shot(b.page, "reconnect");

    evidence.phase = "⑥ 移动触发附近刷新";
    const rules = welcome.info.rules;
    expect(rules.visionRadius).toBe(10);
    const center = { x: circle.center.x, y: circle.center.y };
    const inView = (pos: Tile) => Math.hypot(pos.x - center.x, pos.y - center.y) <= rules.visionRadius;
    await b.page.bringToFront();
    await b.page.getByTestId("world-canvas").focus();
    const visibleSelector = selector("visible-circle");
    // An eastbound building blocks the spawn row. The open row four tiles north is still in view.
    const north = await walk(b.page, b.wire, "w", pos => pos.y <= center.y - 3.8);
    expect(inView(north.data.self.avatar.tile)).toBe(true);
    await arm(b.page, { name: "outside circle missing", selector: visibleSelector, absent: true });
    const beforeEast = Date.now();
    const east = await walk(b.page, b.wire, "d", pos => pos.x - center.x >= rules.visionRadius + 5);
    const out = await hit(b.page, "outside circle missing");
    const firstOutside = b.wire.statuses.find(frame => frame.at >= beforeEast && !inView(frame.data.self.avatar.tile));
    if (!firstOutside) throw new Error("未收到走出视野的 Status");
    evidence.timing("⑥ 离开视野", "B 出视野 WS Status", firstOutside.at, "B visible-circle 消失", out.at, undefined, true);
    const absent = await marker(b.page).count();
    expect(absent, "B 走出视野后圈标记须消失").toBe(0);
    await arm(b.page, { name: "returned circle", selector: visibleSelector });
    const returnCursor = b.wire.frames.length;
    const beforeReturn = Date.now();
    await walk(b.page, b.wire, "a", pos => pos.x <= center.x);
    const returned = await hit(b.page, "returned circle");
    const crossing = b.wire.statuses.find(frame => frame.at >= beforeReturn && inView(frame.data.self.avatar.tile));
    if (!crossing) throw new Error("未收到返回视野的 Status");
    const candidates = b.wire.requests.filter(request => request.endpoint === "circle/nearby" && request.at >= beforeReturn &&
      request.finishedAt !== undefined && request.status === 200 && request.replyAt !== undefined && request.replyAt <= returned.at + 2);
    let returnedFrom: Request | undefined;
    for (const request of candidates) {
      const result = NearbyCirclesSchema.safeParse(await b.wire.body(request));
      if (result.success && result.data.some(found => found.id === circle.id)) { returnedFrom = request; break; }
    }
    if (!returnedFrom) throw new Error("位置触发的 nearby 响应未取回该圈");
    const movementRelay = b.wire.frames.slice(returnCursor).some(({ at, data }) => at <= returned.at + 2 &&
      data.kind === "Relay" && data.event.kind === "Social" && data.event.event.kind === "CircleChanged" &&
      data.event.event.circle.id === circle.id);
    expect(movementRelay, "入视野时应由 nearby 取数补回已有圈").toBe(false);
    expect(await marker(b.page).getAttribute("data-circle") === circle.id, "回到视野后须出现同一个圈").toBe(true);
    evidence.steps.push({
      name: "⑥ 键盘和坐标", keys: ["W", "D", "A"], outsideEastTiles: ms(east.data.self.avatar.tile.x - center.x),
      outsideStatusUtc: utc(east.at), outsideDomUtc: utc(out.at), firstInViewPos: crossing.data.self.avatar.tile,
      nearbyRequestUtc: utc(returnedFrom.at), recoveredViaNearby: true,
    });
    evidence.timing("⑥ 重回视野", "B 入视野 WS Status", crossing.at, "B visible-circle", returned.at, 2000);
    evidence.timing("⑥ nearby 响应到可见", "B HTTP circle/nearby", returnedFrom.replyAt!, "B visible-circle", returned.at, 2000);
    evidence.outcome = "PASS";
  } finally {
    evidence.save(wires);
    await Promise.all(contexts.map(context => context.close()));
  }
});
