import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { ActorSchema } from "../src/infrastructure/contract";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({ browserName: "chromium", viewport, launchOptions: {
  channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded,
} });
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, Math.max(0, ms)));
const within = (deadline: number) => ({ timeout: Math.max(1, Math.ceil(deadline - performance.now())) });
type Role = "A" | "B";
type Endpoint = "relations" | "inbox" | "history";
type Counts = Record<Endpoint, number>;
type Requests = { endpoint: Endpoint; utcMs: number; elapsedMs: number; phase: string }[];
type Change = { state: DocumentVisibilityState; utcMs: number };
declare global { interface Window { socialTestVisibility: Change[] } }
const endpoints = new Map<string, Endpoint>([
  ["/api/v1/social/relations", "relations"], ["/api/v1/chat/inbox", "inbox"], ["/api/v1/chat/history", "history"],
]);
function counts(rows: Requests): Counts {
  const found = { relations: 0, inbox: 0, history: 0 };
  for (const row of rows) found[row.endpoint]++;
  return found;
}
class Evidence {
  phase = "setup";
  started = Date.now();
  requests: Record<Role, Requests> = { A: [], B: [] };
  quiet: { startUtcMs: number; endUtcMs: number } | null = null;
  a5: Record<string, unknown> = { outcome: "not-run" };
  constructor(readonly dir: string) { mkdirSync(dir, { recursive: true }); }
  json(name: string, data: unknown) { writeFileSync(join(this.dir, name), JSON.stringify(data, null, 2) + "\n"); }
  note(text: string) {
    appendFileSync(join(this.dir, "r1-social-steps.txt"), new Date().toISOString() + " | " + text + "\n");
    console.log(text);
  }
  async network(page: Page, role: Role, origin: string) {
    const cdp = await page.context().newCDPSession(page);
    let sentSteps = 0;
    const worldSockets = new Set<string>();
    cdp.on("Network.webSocketCreated", event => {
      const url = new URL(event.url);
      if (url.host === new URL(origin).host && url.pathname === "/ws") worldSockets.add(event.requestId);
    });
    cdp.on("Network.webSocketFrameSent", event => {
      if (worldSockets.has(event.requestId) && event.response.opcode === 1) {
        try { if (JSON.parse(event.response.payloadData).kind === "Walk") sentSteps++; } catch { /* Not a game Step. */ }
      }
    });
    cdp.on("Network.requestWillBeSent", event => {
      const url = new URL(event.request.url);
      if (url.origin !== origin || event.request.method !== "GET") return;
      const endpoint = endpoints.get(url.pathname);
      if (!endpoint) return;
      const utcMs = event.wallTime * 1000;
      this.requests[role].push({ endpoint, utcMs, elapsedMs: utcMs - this.started, phase: this.phase });
    });
    await cdp.send("Network.enable");
    return () => sentSteps;
  }
  save() {
    const ended = Date.now();
    for (const role of ["A", "B"] as const) {
      const requests = this.requests[role];
      const buckets30s = [];
      for (let start = this.started; start < ended; start += 30_000) {
        const end = Math.min(start + 30_000, ended);
        const found = counts(requests.filter(r => r.utcMs >= start && r.utcMs < end));
        buckets30s.push({ startUtcMs: start, endUtcMs: end, ...found, relationsPlusInbox: found.relations + found.inbox });
      }
      const quiet = this.quiet;
      const quiet30s = quiet && { ...quiet, ...counts(requests.filter(r => r.utcMs >= quiet.startUtcMs && r.utcMs < quiet.endUtcMs)) };
      this.json("r1-" + role.toLowerCase() + "-requests.json", { role, startUtcMs: this.started, endUtcMs: ended, totals: counts(requests), buckets30s, quiet30s, requests });
    }
    this.json("r1-a5-visibility.json", this.a5);
  }
}

// A owns a native default context: Chromium selects its active tab, without Playwright's focus emulation.
class PlayerBrowser {
  private profile = mkdtempSync(join(tmpdir(), "ahc-social-e2e-"));
  private child?: ChildProcess;
  browser?: Browser;
  async start() {
    const child = this.child = spawn(chromium.executablePath(), [
      "--headless=new", "--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-sync",
      "--window-size=1440,900", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
      "--user-data-dir=" + this.profile, "about:blank",
    ], { stdio: "ignore", windowsHide: true });
    await new Promise<void>((done, reject) => { child.once("spawn", done); child.once("error", reject); });
    const portFile = join(this.profile, "DevToolsActivePort");
    const until = performance.now() + 15_000;
    let port = 0;
    while (!port && performance.now() < until && child.exitCode === null) {
      if (existsSync(portFile)) port = Number(readFileSync(portFile, "utf8").split(/\r?\n/, 1)[0]);
      if (!port) await pause(100);
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("A 的原生 Chromium 未报告本机调试端口");
    this.browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true, timeout: 15_000 });
    const context = this.browser.contexts()[0];
    if (!context) throw new Error("缺少原生默认上下文");
    return context;
  }
  async close() {
    try {
      if (this.browser?.isConnected()) {
        const cdp = await this.browser.newBrowserCDPSession();
        await cdp.send("Browser.close").catch(() => {});
        await this.browser.close();
      }
    } finally {
      const child = this.child;
      if (child?.pid) {
        const deadline = performance.now() + 5000;
        while (child.exitCode === null && child.signalCode === null && performance.now() < deadline) await pause(100);
        if (child.exitCode === null && child.signalCode === null) {
          const exited = new Promise<void>(done => child.once("exit", () => done()));
          child.kill(); await exited;
        }
      }
      const owned = realpathSync(this.profile);
      if (dirname(owned) !== realpathSync(tmpdir()) || !basename(owned).startsWith("ahc-social-e2e-")) throw new Error("临时 profile 路径不符");
      rmSync(owned, { recursive: true, maxRetries: 8, retryDelay: 200 });
    }
  }
}
async function checkLaunch(browser: Browser, role: Role, evidence: Evidence) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { arguments: argv } = await cdp.send("Browser.getBrowserCommandLine");
    const [exe, ...args] = argv;
    if (!exe) throw new Error("缺少 Chromium 可执行文件");
    const safe = args.map(arg => /^--[\w-]+$/.test(arg) || /^--headless=(new|old)$/.test(arg)
      || ["about:blank", "--window-size=1440,900", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0"].includes(arg)
      ? arg : arg.startsWith("--") ? arg.split("=")[0] + "=<redacted>" : "<redacted>");
    appendFileSync(join(evidence.dir, "r1-browser-argv.txt"), role + ": Chromium " + browser.version()
      + ", Browser.getBrowserCommandLine (sanitized): " + [basename(exe), ...safe].join(" ") + "\n");
    expect(realpathSync(exe) === realpathSync(chromium.executablePath())).toBe(true);
    expect(args.some(arg => arg.split("=")[0] === "--headless")).toBe(true);
    for (const flag of excluded) expect(args.some(arg => arg.split("=")[0] === flag)).toBe(false);
  } finally { await cdp.detach(); }
}
async function register(context: BrowserContext, origin: string) {
  const handle = "social_" + randomBytes(5).toString("hex");
  const r = await context.request.post(origin + "/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(r.status()).toBe(200);
  return ActorSchema.parse(await r.json()).account.id;
}
function accountRow(page: Page, id: string, testId: string) {
  return page.locator('[data-testid="' + testId + '"][data-account="' + id + '"]');
}
function invitation(page: Page, id: string, subject: string) {
  return page.locator('[data-testid="invitation-prompt"][data-from="' + id + '"][data-subject="' + subject + '"]');
}
async function shot(page: Page, evidence: Evidence, name: string) {
  await page.bringToFront();
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
  await page.screenshot({ path: join(evidence.dir, "r1-" + name + ".png"), fullPage: true, timeout: 15_000 });
}
async function hold(page: Page, key: string, ms: number) {
  await page.bringToFront();
  expect(await page.evaluate(() => document.visibilityState)).toBe("visible");
  await page.keyboard.down(key);
  try { await pause(ms); } finally { await page.keyboard.up(key); }
}
async function showContacts(page: Page) {
  const dock = page.getByTestId("chat-dock");
  if (await dock.getAttribute("data-expanded") !== "true") await page.getByTestId("chat-toggle").click();
  const tab = page.getByTestId("chat-contacts");
  if (await tab.getAttribute("aria-pressed") !== "true") await tab.click();
  const back = page.getByTestId("chat-back");   // 会话在通讯录里打开时，返回才看到列表
  if (await back.isVisible()) await back.click();
  await expect(page.getByTestId("chat-contacts-view")).toBeVisible();
}
async function showConversations(page: Page) {
  // 从通讯录点开的会话就在通讯录页里显示（主人反馈 2026-12-08）；只有停在通讯录列表时才切回会话页签。
  const tab = page.getByTestId("chat-contacts");
  if (await tab.getAttribute("aria-pressed") === "true" && !await page.getByTestId("chat-back").isVisible()) await tab.click();
  await expect(page.getByTestId("chat-contacts-view")).toBeHidden();
}
async function dismissPicker(page: Page) {
  if (await page.getByTestId("acquaint-picker").isVisible()) {
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("acquaint-picker")).toBeHidden();
  }
}

async function background(a: Page, evidence: Evidence) {
  const data = evidence.a5 = {
    outcome: "failed", method: "native foreground tab on A's existing headless Chromium window",
    hiddenMs: null as number | null, hiddenCounts: null as Counts | null, resumeCounts: null as Counts | null,
    resumeFirstMs: {} as Partial<Record<Endpoint, number>>, observations: [] as { point: string; state: DocumentVisibilityState; utcMs: number; doc: number }[],
    changes: [] as Change[], reason: "",
  };
  const read = async (point: string) => {
    const event = await a.evaluate(() => ({ state: document.visibilityState, utcMs: performance.timeOrigin + performance.now(), doc: performance.timeOrigin }));
    data.observations.push({ point, ...event });
    return event;
  };
  const before = await read("before");
  expect(before.state).toBe("visible");
  await expect(a.getByTestId("chat-input")).toBeEnabled();
  const cover = await a.context().newPage();
  try {
    await cover.bringToFront();
    const limit = performance.now() + 2000;
    let first = await read("after tab switch");
    while (first.state !== "hidden" && performance.now() < limit) {
      await pause(150);
      first = await read("waiting for hidden");
    }
    await pause(6000);
    await read("midpoint");
    await pause(6100);
    const beforeReturn = await read("before return");
    await a.bringToFront();
    await expect.poll(() => a.evaluate(() => document.visibilityState)).toBe("visible");
    const returned = await read("returned");
    expect(returned.doc, "时间线必须来自同一个世界文档").toBe(before.doc);
    // CDP request start and the document's events both use browser epoch milliseconds.
    await pause(1100);
    data.changes = await a.evaluate(() => window.socialTestVisibility.slice());
    const changes = data.changes.filter(e => e.utcMs >= before.utcMs);
    const hidden = beforeReturn.state === "hidden" ? changes.filter(e => e.state === "hidden" && e.utcMs <= beforeReturn.utcMs).at(-1) : undefined;
    const visible = hidden && changes.find(e => e.utcMs > hidden.utcMs && e.state === "visible");
    if (hidden && visible) data.hiddenMs = visible.utcMs - hidden.utcMs;
    if (!hidden || !visible || data.hiddenMs === null || data.hiddenMs < 12_000) {
      data.outcome = "requires-u10";
      data.reason = "No continuous native hidden-to-visible interval of at least 12 seconds; see observed document states.";
      evidence.note("⑩ REQUIRES-U10 浏览器未产生连续 12 秒的 hidden 区间。");
      return;
    }
    const requests = evidence.requests.A;
    data.hiddenCounts = counts(requests.filter(r => r.utcMs >= hidden.utcMs && r.utcMs < visible.utcMs));
    const resumed = requests.filter(r => r.utcMs >= visible.utcMs && r.utcMs <= visible.utcMs + 1000);
    data.resumeCounts = counts(resumed);
    for (const endpoint of endpoints.values()) {
      const first = requests.find(r => r.utcMs >= visible.utcMs && r.endpoint === endpoint);
      if (first) data.resumeFirstMs[endpoint] = first.utcMs - visible.utcMs;
    }
    data.reason = "Each request start is evaluated against the native visibilitychange timestamps.";
    expect(data.hiddenCounts).toEqual({ relations: 0, inbox: 0, history: 0 });
    expect(data.resumeCounts).toEqual({ relations: 1, inbox: 1, history: 1 });
    data.outcome = "passed";
    evidence.note("⑩ PASS hidden " + Math.round(data.hiddenMs) + "ms，三类请求为零；恢复后首次请求 ms=" + JSON.stringify(data.resumeFirstMs));
  } finally {
    if (!a.isClosed()) data.changes = await a.evaluate(() => window.socialTestVisibility.slice()).catch(() => data.changes);
    evidence.json("r1-a5-visibility.json", data);
    await a.bringToFront();
    await cover.close();
  }
}

test("两名玩家搭话、好友、私聊、屏蔽与实际可见性轮询", async ({ browser, baseURL }, info) => {
  test.setTimeout(230_000);
  if (!baseURL) throw new Error("缺少 Vite baseURL");
  const origin = new URL(baseURL).origin;
  const evidence = new Evidence(process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("social"));
  const owner = new PlayerBrowser();
  let other: BrowserContext | undefined;
  try {
    const first = await owner.start();
    other = await browser.newContext({ baseURL, viewport });
    await Promise.all([checkLaunch(owner.browser!, "A", evidence), checkLaunch(browser, "B", evidence)]);
    await first.addInitScript(() => {
      if (window !== window.top) return;
      window.socialTestVisibility = [];
      const record = () => window.socialTestVisibility.push({ state: document.visibilityState, utcMs: performance.timeOrigin + performance.now() });
      record(); document.addEventListener("visibilitychange", record, true);
    });
    const [aId, bId] = await Promise.all([register(first, origin), register(other, origin)]);
    expect(aId === bId).toBe(false);
    const a = first.pages()[0] ?? await first.newPage();
    await a.setViewportSize(viewport);
    const b = await other.newPage();
    const [aSentSteps] = await Promise.all([evidence.network(a, "A", origin), evidence.network(b, "B", origin)]);
    const aButton = a.getByTestId("acquaint-button");
    const aTarget = accountRow(a, bId, "acquaint-target");
    const bTarget = accountRow(b, aId, "acquaint-target");
    const aFriend = accountRow(a, bId, "friend-row");
    const bFriend = accountRow(b, aId, "friend-row");
    const aInput = a.getByTestId("chat-input"), bInput = b.getByTestId("chat-input");

    evidence.phase = "①";
    await a.goto(origin + "/");
    await expect(a.getByTestId("connection-state")).toHaveText("已连接");
    await b.goto(origin + "/");
    await expect(b.getByTestId("connection-state")).toHaveText("已连接");
    for (const page of [a, b]) {
      expect(await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))).toEqual(viewport);
      await expect(page.getByTestId("minimap-coords")).toHaveText(/^\(\d+, \d+\)$/);
    }
    await expect(a.getByTestId("minimap-coords")).toHaveText("(61, 35)");
    const secondTile = await b.getByTestId("minimap-coords").innerText();
    const [x, y] = secondTile.match(/\d+/g)!.map(Number);
    expect(Math.abs(x! - 61) + Math.abs(y! - 35)).toBe(1);
    await expect(aButton).toBeEnabled();
    evidence.note("① PASS 两个独立账号分别出生在 (61, 35) 和相邻空格 " + secondTile + "，可以搭话。");
    evidence.phase = "quiet-30s";
    const quietStart = Date.now();
    await pause(30_000);
    evidence.quiet = { startUtcMs: quietStart, endUtcMs: quietStart + 30_000 };

    evidence.phase = "②";
    await hold(b, "d", 2500);
    const far = performance.now();
    await expect(aButton).toBeDisabled(within(far + 1000));
    await expect(aButton).toHaveAttribute("title", "附近 4 格内没有人", within(far + 1000));
    const farTile = await b.getByTestId("minimap-coords").innerText();
    await hold(b, "a", 2000);
    await expect(aButton).toBeEnabled();
    evidence.note("② PASS B 按 D 2.5 秒后 " + farTile + "、A 不能搭话；按 A 2 秒返回 " + await b.getByTestId("minimap-coords").innerText() + "、A 可搭话。");

    evidence.phase = "③";
    await aButton.click();
    await expect(aTarget).toBeVisible();
    await aTarget.getByTestId("acquaint-send").click();
    const inviteLimit = performance.now() + 7000;
    const prompt = invitation(b, aId, "Acquaint");
    await Promise.all([expect(aTarget.getByTestId("acquaint-status")).toContainText("已发出邀请", within(inviteLimit)),
      expect(prompt).toBeVisible(within(inviteLimit))]);
    const countdown = await prompt.getByTestId("invitation-countdown").innerText();
    const number = /^(\d+)\s*(分钟|秒)$/.exec(countdown.trim());
    expect(number).not.toBeNull();
    const remaining = Number(number![1]) * (number![2] === "分钟" ? 60 : 1);
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(600);
    await shot(a, evidence, "acquaint");
    await shot(b, evidence, "prompt");
    await prompt.getByTestId("invitation-accept").click();
    const friendLimit = performance.now() + 7000;
    evidence.note("③ PASS 7 秒内出现来自 A 的搭话邀请，倒计时 " + countdown + "，B 接受。");

    evidence.phase = "④";
    await Promise.all(([[a, aFriend], [b, bFriend]] as const).map(async ([page, row]) => {
      await showContacts(page);
      const list = page.getByTestId("friend-section-temporary").getByTestId("friend-row");
      await expect(list).toHaveCount(1, within(friendLimit));
      await expect(row).toHaveAttribute("data-tier", "temporary", within(friendLimit));
      await expect(row.getByTestId("friend-remaining")).toHaveText(/^(24|23)h$/, within(friendLimit));
    }));
    await dismissPicker(a);
    await shot(a, evidence, "temporary");
    evidence.note("④ PASS 临时栏双方各一行对方，剩余时长 " + await aFriend.getByTestId("friend-remaining").innerText() + " / " + await bFriend.getByTestId("friend-remaining").innerText() + "。");

    evidence.phase = "⑤";
    await aFriend.getByTestId("friend-open").click();
    await showConversations(a);
    await b.getByTestId("chat-toggle").click();
    const systemLabel = a.getByTestId("message").first().getByTestId("message-label");
    await expect(systemLabel).toHaveText("系统");
    await expect(systemLabel).toHaveCSS("color", "rgb(138, 138, 138)");
    await expect(b.getByTestId("chat-dock").locator("button[aria-expanded]")).toHaveAttribute("aria-expanded", "false");
    await expect(bInput).toBeHidden();
    const aCoords = a.getByTestId("minimap-coords");
    const tileBefore = await aCoords.innerText();
    const priorSteps = aSentSteps();
    await aInput.focus();
    await expect(aInput).toBeFocused();
    for (const key of ["w", "a", "s", "d", "Space"]) await aInput.press(key, { delay: 100 });
    await a.keyboard.insertText("你好");
    await expect(aInput).toHaveValue("wasd 你好");
    await expect(aCoords).toHaveText(tileBefore);
    await expect(a.getByTestId("big-map")).toBeHidden();
    await aInput.press("Enter");
    const unreadLimit = performance.now() + 7000;
    const sent = a.getByTestId("message").filter({ hasText: "wasd 你好" });
    await Promise.all([expect(sent.getByTestId("message-label")).toHaveText("人类", within(unreadLimit)),
      expect(b.getByTestId("chat-unread-total")).toHaveText("2", within(unreadLimit))]);
    await expect(sent.getByTestId("message-label")).toHaveCSS("color", "rgb(242, 140, 40)");
    await expect(aCoords).toHaveText(tileBefore);
    await expect(a.getByTestId("big-map")).toBeHidden();
    expect(aSentSteps() - priorSteps).toBe(0);
    await shot(a, evidence, "chat");
    evidence.note("⑤ PASS 系统灰、人类橙，输入 wasd 与空格后坐标不变、无 Step、大地图未打开。");

    evidence.phase = "⑥";
    await shot(b, evidence, "unread");
    await showContacts(b);
    await bFriend.getByTestId("friend-open").click();
    await showConversations(b);
    await expect(b.getByTestId("chat-unread-total")).toHaveText("0", { timeout: 7000 });
    const reply = "我收到你的消息了";
    await bInput.fill(reply);
    await bInput.press("Enter");
    const replyLimit = performance.now() + 5000;
    await expect(a.getByTestId("message-body").filter({ hasText: reply })).toHaveText(reply, within(replyLimit));
    evidence.note("⑥ PASS B 折叠时 ✉2，打开后 7 秒内角标消失，回复 5 秒内出现在 A 的会话。");

    evidence.phase = "⑦";
    for (const n of [2, 3]) {
      for (const [sender, recipient] of [[a, b], [b, a]] as const) {
        const text = (sender === a ? "A" : "B") + " 的第 " + n + " 条私聊";
        const input = sender.getByTestId("chat-input");
        await input.fill(text);
        await input.press("Enter");
        await expect(recipient.getByTestId("message-body").filter({ hasText: text })).toBeVisible();
      }
    }
    await showContacts(a);
    await aFriend.getByTestId("friend-menu").click();
    await aFriend.getByTestId("friend-promote").click();
    const promote = aFriend.getByTestId("friend-promote");
    const promotePrompt = invitation(b, aId, "Promote");
    await Promise.all([expect(promote).toHaveText("等待对方确认"), expect(promote).toBeDisabled(), expect(promotePrompt).toBeVisible({ timeout: 7000 })]);
    await promotePrompt.getByTestId("invitation-accept").click();
    await showContacts(b);
    await Promise.all(([[a, bId], [b, aId]] as const).map(async ([p, id]) => {
      await expect(p.getByTestId("friend-section-temporary").getByTestId("friend-row")).toHaveCount(0, { timeout: 7000 });
      const permanent = p.getByTestId("friend-section-permanent").getByTestId("friend-row");
      await expect(permanent).toHaveCount(1);
      await expect(permanent).toHaveAttribute("data-account", id);
    }));
    await showConversations(a);
    if (!await a.getByTestId("chat-back").isVisible()) await a.getByTestId("conversation-item").first().click();
    const upgraded = a.getByTestId("message").filter({ hasText: "成为永久好友" });
    await expect(upgraded.getByTestId("message-label")).toHaveText("系统", { timeout: 7000 });
    await shot(a, evidence, "permanent");
    evidence.note("⑦ PASS A 等待确认，B 接受；双方从临时栏进入永久栏，会话出现升级系统消息。");

    evidence.phase = "⑩";
    let backgroundProblem: unknown;
    try { await background(a, evidence); } catch (e) {
      backgroundProblem = e;
      evidence.note("⑩ FAILED 真实隐藏/恢复请求或原生页面检查失败，详见 r1-a5-visibility.json。");
    }

    evidence.phase = "⑧";
    await a.getByTestId("chat-back").click();
    const convo = a.getByTestId("conversation-item");
    await expect(convo).toHaveCount(1);
    const originalConversation = await convo.getAttribute("data-conversation");
    expect(originalConversation).toBeTruthy();
    await showContacts(a);
    await aFriend.getByTestId("friend-menu").click();
    await aFriend.getByTestId("friend-remove").click();
    await aFriend.getByTestId("confirm-ok").click();
    const removeLimit = performance.now() + 7000;
    await Promise.all([a, b].map(p => expect(p.getByTestId("friend-row")).toHaveCount(0, within(removeLimit))));
    const item = a.locator('[data-testid="conversation-item"][data-conversation="' + originalConversation + '"]');
    await showConversations(a);
    const heading = a.getByTestId("chat-dock").locator("button[aria-expanded]");
    if (await heading.getAttribute("aria-expanded") === "true") await a.getByTestId("chat-toggle").click();
    await a.getByTestId("chat-toggle").click();
    await expect(heading).toHaveAttribute("aria-expanded", "true");
    if (await item.isVisible()) await item.click();
    await expect(a.locator('[data-testid="chat-input"]:visible:enabled')).toHaveCount(0);
    evidence.note("⑧ PASS 删除并确认后双方好友栏为空，重开聊天窗未出现可写输入框。");

    evidence.phase = "⑨";
    await aButton.click();
    await aTarget.getByTestId("acquaint-block").click();
    await aTarget.getByTestId("confirm-ok").click();
    await showContacts(a);
    const blocked = accountRow(a, bId, "blocked-row");
    await expect(a.getByTestId("friend-section-blocked")).toBeVisible();
    await expect(blocked).toBeVisible();
    await dismissPicker(a);
    await b.getByTestId("acquaint-button").click();
    await bTarget.getByTestId("acquaint-send").click();
    await expect(bTarget.getByTestId("acquaint-status")).toContainText("无法向对方发送邀请");
    await shot(a, evidence, "blocked");
    await blocked.getByTestId("unblock").click();
    await expect(a.getByTestId("friend-section-blocked")).toBeHidden();
    evidence.note("⑨ PASS A 屏蔽了 B，B 搭话收到明确拒绝，解除后屏蔽栏消失。");
    if (backgroundProblem) throw backgroundProblem;
  } finally {
    try { evidence.save(); } finally { try { await other?.close(); } finally { await owner.close(); } }
  }
});
