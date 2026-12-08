import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  ActorSchema, CircleSchema, ClientFrameSchema, CommandErrorSchema, MessageSchema, HistorySchema, RelationsSchema,
  ServerFrameSchema, type Circle, type Tile,
} from "../src/infrastructure/contract";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({ browserName: "chromium", viewport, launchOptions: {
  channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded,
} });

type Role = "A" | "B" | "C";
type Status = { at: number; pos: Tile; mp: number; account: string };
type Player = { role: Role; page: Page; context: BrowserContext; handle: string; wire: {
  statuses: Status[]; stepCount: number; connections: number; closes: number;
} };
type Spend = { player: Player; label: string; start: number; before: number; prior: Status; receivedAt?: number; after?: number; readAt?: number };
const latest = (p: Player) => p.wire.statuses.at(-1)!;
const within = (deadline: number) => ({ timeout: Math.max(1, deadline - Date.now()) });
const distance = (p: Tile, center: Tile) => Math.hypot(p.x - center.x, p.y - center.y);
const utc = (at: number) => new Date(at).toISOString();
async function checkBrowser(browser: Browser) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { arguments: [executable, ...args] } = await cdp.send("Browser.getBrowserCommandLine");
    expect(executable && realpathSync(executable)).toBe(realpathSync(chromium.executablePath()));
    expect(args.some(arg => arg === "--headless" || arg === "--headless=new")).toBe(true);
    for (const flag of excluded) expect(args.some(arg => arg.split("=")[0] === flag)).toBe(false);
    return `${basename(executable!)} ${browser.version()} headless=true excluded_flags_absent=true`;
  } finally { await cdp.detach(); }
}

class Evidence {
  readonly started = Date.now();
  readonly players: Player[] = [];
  readonly spends: Spend[] = [];

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "r1-m3-steps.txt"), "029 M3 三账号验收 " + utc(this.started) + "\n");
  }

  note(line: string) {
    appendFileSync(join(this.dir, "r1-m3-steps.txt"), "+" + (Date.now() - this.started) + "ms | " + line + "\n");
  }

  async stage(name: string, run: (notes: string[]) => Promise<void>) {
    await test.step(name, async () => {
      const start = Date.now();
      const notes: string[] = [];
      let passed = false;
      this.note(name + " 开始");
      try {
        await run(notes);
        passed = true;
      } finally {
        for (const note of notes) this.note(name + " | " + note);
        for (const p of this.players) {
          const snapshot = await p.page.evaluate(() => {
            const field = (id: string) => document.querySelector('[data-testid="' + id + '"]')?.textContent?.trim() ?? null;
            return { connection: field("connection-state"), nearby: field("nearby-count"), mp: field("mp-value"),
              coords: field("minimap-coords"), phase: field("circle-phase"), members: field("circle-members"),
              channel: document.querySelector('[data-testid="conversation-item"][aria-pressed="true"]')?.getAttribute("data-channel") ?? null };
          }).catch(() => null);
          this.note(name + " | " + p.role + " " + JSON.stringify(snapshot));
        }
        this.note(name + (passed ? " PASS " : " FAIL ") + (Date.now() - start) + "ms");
        this.saveMp();
      }
    });
  }

  saveMp() {
    const lines = ["用途 | 账号 | 操作 UTC | HUD 前 | 扣费前最后 Status UTC / 实际 MP | 成功响应 UTC | HUD 后 | 后读数 UTC | 下一条同账号 Status UTC / 实际 MP"];
    for (const s of this.spends) {
      const after = s.receivedAt;
      const next = after === undefined ? undefined : s.player.wire.statuses.find(x => x.at >= after);
      lines.push([s.label, s.player.role, utc(s.start), s.before, utc(s.prior.at) + " / " + s.prior.mp, after && utc(after), s.after,
        s.readAt && utc(s.readAt), next ? utc(next.at) + " / " + next.mp : "尚未收到后续 Status"].join(" | "));
    }
    writeFileSync(join(this.dir, "r1-mp.txt"), lines.join("\n") + "\n");
  }

  async spend(p: Player, label: string, path: string, act: () => Promise<unknown>) {
    const before = await hudMp(p.page);
    const sample: Spend = { player: p, label, start: Date.now(), before, prior: latest(p) };
    this.spends.push(sample);
    const [response] = await Promise.all([
      p.page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === "POST")
        .then(r => { sample.receivedAt = Date.now(); return r; }),
      act(),
    ]);
    expect(response.ok()).toBe(true);
    const receivedAt = sample.receivedAt!;
    if (path.endsWith("/circle/create")) {
      // MP 每秒回 4 点：服务器刚重启时回复要 2–3 秒，HUD 的降幅会被回复的量吃掉（r31：降 8，服务器自己报 88.6）。
      // 收到新的 Status 就要求 HUD 与它推算的值一致；还没收到就按点击以来最多回复的量放宽「降了约 15」。
      const regenPerSec = 4;
      await expect.poll(async () => {
        sample.after = await hudMp(p.page);
        sample.readAt = Date.now();
        const status = [...p.wire.statuses].reverse().find(s => s.at >= sample.start);
        if (status) return Math.abs(sample.after - Math.min(100, status.mp + regenPerSec * (sample.readAt - status.at) / 1000)) <= 2;
        return before - sample.after >= 15 - regenPerSec * (sample.readAt - sample.start) / 1000 - 1;
      }, { ...within(receivedAt + 1000), intervals: [10, 20, 30] }).toBe(true);
      expect(sample.readAt! - receivedAt).toBeLessThanOrEqual(1000);
    } else {
      await response.finished();
      await p.page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      sample.after = await hudMp(p.page);
      sample.readAt = Date.now();
    }
    this.saveMp();
    return { response, before, after: sample.after!, receivedAt, readAt: sample.readAt! };
  }
}

declare global {
  interface Window { m3ConnectionChanges: string[] }
}

async function player(browser: Browser, role: Role, origin: string, evidence: Evidence): Promise<Player> {
  const context = await browser.newContext({ baseURL: origin, viewport });
  await context.addInitScript(() => {
    const changes: string[] = [];
    window.m3ConnectionChanges = changes;
    const record = () => {
      const state = document.querySelector('[data-testid="connection-state"]')?.textContent ?? "无连接状态";
      if (changes.at(-1) !== state) changes.push(state);
    };
    new MutationObserver(record).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const page = await context.newPage();
  const p: Player = { role, page, context, handle: "m3_" + randomBytes(5).toString("hex"),
    wire: { statuses: [], stepCount: 0, connections: 0, closes: 0 } };
  evidence.players.push(p);
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.host !== new URL(origin).host || url.pathname !== "/ws") return;
    p.wire.connections++;
    let receivedStatus = false;
    socket.on("close", () => { if (receivedStatus) p.wire.closes++; });
    socket.on("framereceived", ({ payload }) => {
      const frame = ServerFrameSchema.parse(JSON.parse(payload.toString()));
      if (frame.kind === "Status") {
        receivedStatus = true;
        p.wire.statuses.push({ at: Date.now(), pos: frame.self.avatar.tile, mp: frame.self.mp, account: frame.self.avatar.accountId });
      }
    });
    socket.on("framesent", ({ payload }) => {
      if (ClientFrameSchema.parse(JSON.parse(payload.toString())).kind === "Walk") p.wire.stepCount++;
    });
  });
  return p;
}

async function enter(p: Player) {
  const { page, handle } = p;
  const registration = await p.context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(registration.status()).toBe(200);
  const actor = ActorSchema.parse(await registration.json());
  await page.goto("/");
  // 刚换过新世界时 JVM 还是冷的，首个连接在 2 核机器上可能超过默认的 5 秒。
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 30_000 });
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  await expect.poll(() => latest(p)?.account).toBe(actor.account.id);
  expect(await page.evaluate(() => [innerWidth, innerHeight, document.visibilityState])).toEqual([1440, 900, "visible"]);
}

async function hudMp(page: Page) {
  const raw = await page.getByTestId("mp-value").innerText({ timeout: 1000 });
  const m = /^(\d+)\s*\/\s*\d+$/.exec(raw.trim());
  if (!m) throw new Error("无法读取 HUD MP：" + raw);
  return Number(m[1]);
}

function element(p: Player, testId: string, circle: Circle) {
  return p.page.locator(`[data-testid="${testId}"][data-circle="${circle.id}"]`);
}
function circleItem(p: Player, circle: Circle) {
  return p.page.locator(`[data-testid="conversation-item"][data-channel="InCircle"][data-conversation="${circle.conversation}"]`);
}
async function showContacts(p: Player, open: boolean) {
  const toggle = p.page.getByTestId("chat-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  const contacts = p.page.getByTestId("chat-contacts");
  if ((await contacts.getAttribute("aria-pressed") === "true") !== open) await contacts.click();
  const back = p.page.getByTestId("chat-back");   // 会话在通讯录里打开时，返回才看到列表
  if (open && await back.isVisible()) await back.click();
}
async function showConversationList(p: Player) {
  await showContacts(p, false);
  const back = p.page.getByTestId("chat-back");
  if (await back.isVisible()) await back.click();
}
async function openChat(p: Player, circle: Circle) {
  await showConversationList(p);
  const item = circleItem(p, circle);
  await expect(item).toContainText("验收圈");
  await item.click();
  await expect(p.page.getByTestId("chat-back").locator("..").getByText(circle.name, { exact: true })).toBeVisible();
}
async function shot(p: Player, evidence: Evidence, name: string) {
  await p.page.bringToFront();
  await p.page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await p.page.screenshot({ path: join(evidence.dir, "r1-" + name + ".png"), fullPage: true, timeout: 15_000 });
}
async function moveUntil(p: Player, key: string, arrived: (pos: Tile) => boolean) {
  await p.page.bringToFront();
  await p.page.getByTestId("world-canvas").focus();
  await p.page.keyboard.down(key);
  try {
    await expect.poll(() => arrived(latest(p).pos), { timeout: 12_000, intervals: [40, 50] }).toBe(true);
  } finally { await p.page.keyboard.up(key); }
  return Date.now();
}

async function gather(p: Player, center: Tile, notes: string[]) {
  const start = latest(p).pos;
  notes.push(p.role + " 初始位置 " + JSON.stringify(start) + " 距 A 所在格中心 " + distance(start, center).toFixed(3));
  if (distance(start, center) <= 3.5) return;
  for (const axis of ["x", "y"] as const) {
    const delta = center[axis] - latest(p).pos[axis];
    if (Math.abs(delta) <= 1 || distance(latest(p).pos, center) <= 3.5) continue;
    const key = axis === "x" ? (delta > 0 ? "d" : "a") : (delta > 0 ? "s" : "w");
    await moveUntil(p, key, pos => distance(pos, center) <= 3.5 || Math.abs(center[axis] - pos[axis]) <= 1);
    notes.push(p.role + " 按 " + key + " 到 " + JSON.stringify(latest(p).pos));
  }
  expect(distance(latest(p).pos, center)).toBeLessThanOrEqual(3.5);
}

async function runChatChecks(a: Player, b: Player, c: Player, circle: Circle, evidence: Evidence) {
  const trio = [a, b, c];
  const orange = "rgb(242, 140, 40)";
  const gray = "rgb(138, 138, 138)";
  let directConversation = "";

  async function send(p: Player, conversation: string, body: string) {
    await p.page.getByTestId("chat-input").fill(body);
    const sent = await evidence.spend(p, "发送消息", "/api/v1/chat/send",
      () => p.page.getByTestId("chat-send").click());
    const message = MessageSchema.parse(await sent.response.json());
    expect(message).toMatchObject({ conversation, body, author: { kind: "Player", id: latest(p).account, via: "Human" } });
    return { seq: message.seq, body, receivedAt: sent.receivedAt };
  }

  // Match each server-assigned sequence number to the text and the computed label color in each person's UI.
  async function checkMessages(p: Player, sent: { seq: number; body: string }[], systemBody: string, deadline: number) {
    const rows = p.page.getByTestId("message");
    await Promise.all(sent.map(async message => {
      const row = p.page.locator(`[data-testid="message"][data-seq="${message.seq}"]`);
      await expect(row.getByTestId("message-body")).toHaveText(message.body, within(deadline));
      await expect(row.getByTestId("message-label")).toHaveText("人类", within(deadline));
      await expect(row.getByTestId("message-label")).toHaveCSS("color", orange, within(deadline));
    }));
    const first = rows.first();
    await expect(first).toHaveAttribute("data-seq", "1", within(deadline));
    // r19：系统消息显示时把 handle 换成「你」/ 显示名；服务端原文保留在 data-raw。
    await expect(first.getByTestId("message-body")).toHaveAttribute("data-raw", systemBody, within(deadline));
    await expect(first.getByTestId("message-label")).toHaveText("系统", within(deadline));
    const labels = await rows.evaluateAll(items => items.map(item => {
      const label = item.querySelector('[data-testid="message-label"]')!;
      return { seq: Number(item.getAttribute("data-seq")), text: label.textContent, color: getComputedStyle(label).color };
    }));
    for (const [index, label] of labels.entries()) {
      expect(label.seq).toBeGreaterThan(index === 0 ? 0 : labels[index - 1]!.seq);
      if (label.text === "系统") expect(label.color).toBe(gray);
    }
    return labels.map(label => label.seq).join(",");
  }

  await evidence.stage("M3-5 圈聊", async notes => {
    for (const p of trio) await openChat(p, circle);
    const sent: { seq: number; body: string; receivedAt: number }[] = [];
    for (const p of trio) sent.push(await send(p, circle.conversation, `验收圈消息 ${p.role}`));
    const deadline = sent[sent.length - 1]!.receivedAt + 7000;
    const sequences = await Promise.all(trio.map(p => checkMessages(p, sent, a.handle + " 画了一个圈「验收圈」", deadline)));
    notes.push(trio.map((p, i) => p.role + " seq=" + sequences[i]).join("；") + "；人类 " + orange + "；系统 " + gray);
    await shot(b, evidence, "circle-chat");
  });

  await evidence.stage("M3-6 搭话与私聊", async notes => {
    await a.page.getByTestId("acquaint-button").click();
    const target = a.page.locator(`[data-testid="acquaint-target"][data-account="${latest(b).account}"]`);
    const invitation = await evidence.spend(a, "搭话", "/api/v1/social/friend/acquaint",
      () => target.getByTestId("acquaint-send").click());
    const prompt = b.page.locator(`[data-testid="invitation-prompt"][data-from="${latest(a).account}"][data-subject="Acquaint"]`);
    await expect(prompt).toBeVisible(within(invitation.receivedAt + 7000));
    notes.push("B 收到 A 的搭话邀请，距成功响应 " + (Date.now() - invitation.receivedAt) + " ms");
    const [response] = await Promise.all([
      b.page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/social/friend/respond" && r.request().method() === "POST"),
      prompt.getByTestId("invitation-accept").click(),
    ]);
    expect(response.status()).toBe(200);
    const relations = RelationsSchema.parse(await response.json());
    const friend = relations.friends.find(f => f.other === latest(a).account);
    expect(friend?.tier.kind).toBe("Temporary");
    directConversation = friend!.conversation;
    expect(directConversation).not.toBe(circle.conversation);
    if (await a.page.getByTestId("acquaint-picker").isVisible()) {
      await a.page.keyboard.press("Escape");
      await expect(a.page.getByTestId("acquaint-picker")).toBeHidden();
    }
    for (const [p, other] of [[a, b], [b, a]] as const) {
      await showContacts(p, true);
      const temporary = p.page.getByTestId("friend-section-temporary");
      const row = temporary.locator(`[data-testid="friend-row"][data-account="${latest(other).account}"]`);
      await expect(temporary.getByTestId("friend-row")).toHaveCount(1, { timeout: 7000 });
      await expect(row.getByTestId("friend-remaining")).toHaveText(/^(23|24)h$/);
      notes.push(p.role + " 临时好友剩余 " + await row.getByTestId("friend-remaining").innerText());
      await showConversationList(p);
      const item = p.page.locator(`[data-testid="conversation-item"][data-channel="Direct"][data-conversation="${directConversation}"]`);
      await item.click({ timeout: 7000 });
      await expect(p.page.getByTestId("chat-back").locator("..").getByText("私聊", { exact: true })).toBeVisible();
    }
    await showContacts(c, true);
    await expect(c.page.getByTestId("friend-row")).toHaveCount(0);
    const sent = [await send(a, directConversation, "验收私聊 A"), await send(b, directConversation, "验收私聊 B")];
    const deadline = sent[1]!.receivedAt + 7000;
    const systems = a.handle + " 与 " + b.handle + " 成为临时好友";
    const sequences = await Promise.all([a, b].map(p => checkMessages(p, sent, systems, deadline)));
    notes.push("私聊 A/B seq=" + sequences.join(" / ") + "；C 的好友数=0");
    await shot(a, evidence, "friends");
  });

  await evidence.stage("M3-7 消息链", async notes => {
    const records: { role: string; channel: string; mode: string; status: number; raw: string }[] = [];
    const rateLimits: {
      role: Role; source: "api-probe"; method: "GET"; endpoint: string; status: number; retryAfterMs: number | null;
    }[] = [];
    const rateLimitEvidence = join(evidence.dir, "r1-m3-probe-429.json");
    writeFileSync(rateLimitEvidence, "[]\n", "utf8");

    async function getProbe(p: Player, endpoint: "/api/v1/chat/verify" | "/api/v1/chat/history", params: URLSearchParams) {
      const res = await p.context.request.get(endpoint, { params });
      if (res.status() !== 429) return res;

      const parsed = CommandErrorSchema.safeParse(await res.json().catch(() => undefined));
      const retryAfterMs = parsed.success && parsed.data.kind === "RateLimited" ? parsed.data.retryAfterMs : null;
      rateLimits.push({ role: p.role, source: "api-probe", method: "GET", endpoint, status: res.status(), retryAfterMs });
      writeFileSync(rateLimitEvidence, JSON.stringify(rateLimits, null, 2) + "\n", "utf8");
      if (retryAfterMs === null || retryAfterMs < 0) throw new Error("M3-7 的 429 缺少有效的 RateLimited.retryAfterMs");

      await delay(retryAfterMs);
      return p.context.request.get(endpoint, { params });
    }

    async function verify(p: Player, channel: string, conversation: string, anchor?: { seq: number; hash: string }) {
      const params = new URLSearchParams({ conversation });
      if (anchor) { params.set("fromSeq", String(anchor.seq)); params.set("fromHash", anchor.hash); }
      const res = await getProbe(p, "/api/v1/chat/verify", params);
      const raw = await res.text();
      records.push({ role: p.role, channel, mode: anchor ? "fromSeq=1" : "genesis", status: res.status(), raw });
      writeFileSync(join(evidence.dir, "r1-chain.json"), JSON.stringify(records, null, 2) + "\n", "utf8");
      return { status: res.status(), body: JSON.parse(raw) as unknown };
    }
    for (const [channel, conversation] of [["InCircle", circle.conversation], ["Direct", directConversation]] as const) {
      const full = await verify(a, channel, conversation);
      expect(full.status).toBe(200);
      const res = await getProbe(a, "/api/v1/chat/history", new URLSearchParams({ conversation, limit: "50" }));
      expect(res.status()).toBe(200);
      const history = HistorySchema.parse(await res.json());
      expect(history.length).toBeGreaterThanOrEqual(3);
      const newest = history[0]!, first = history[history.length - 1]!;
      expect(first.seq).toBe(1);
      expect(newest.seq).toBe(Math.max(...history.map(message => message.seq)));
      expect(newest.hash).toMatch(/^[a-f0-9]{64}$/);
      const suffix = await verify(a, channel, conversation, first);
      expect(suffix.status).toBe(200);
      expect(full.body).toEqual({ kind: "Intact", upTo: newest.seq, hash: newest.hash });
      expect(suffix.body).toEqual(full.body);
      notes.push(channel + " 完整 / 从第 1 条两次结果一致，upTo=" + newest.seq + "，hash=" + newest.hash);
    }
    const denied = await verify(c, "Direct", directConversation);
    expect(denied.status).toBe(403);
    expect(denied.body).toEqual({ kind: "Forbidden", reason: "conversation" });
    notes.push("C 读取 A–B 私聊校验结果为 403 Forbidden(conversation)");
  });
}

test("三个账号完成绿圈到黄圈、圈聊、私聊与消息链验收", async ({ browser, baseURL }, info) => {
  test.setTimeout(480_000);
  if (!baseURL) throw new Error("缺少 Vite baseURL");
  const evidence = new Evidence(process.env.AHC_029_EVIDENCE_DIR ?? info.outputPath("m3"));
  const origin = new URL(baseURL).origin;
  const [a, b, c] = await Promise.all([
    player(browser, "A", origin, evidence), player(browser, "B", origin, evidence), player(browser, "C", origin, evidence),
  ]);
  const all = [a, b, c];
  let circle: Circle;
  let bAcceptedAt = 0;
  let atRest: number[] = [];
  const row = (p: Player) => element(p, "circle-row", circle);
  const visible = (p: Player) => element(p, "visible-circle", circle);
  const invite = (p: Player) => p.page.locator('[data-testid="invitation-prompt"][data-subject="ToCircle"][data-circle="' + circle.id + '"]');
  const center = () => ({ x: circle.center.x, y: circle.center.y });
  const stepCounts = () => all.map(p => p.wire.stepCount);

  try {
    await evidence.stage("M3-1 三人进入世界", async notes => {
      notes.push(await checkBrowser(browser));
      await Promise.all(all.map(enter));
      expect(new Set(all.map(p => latest(p).account)).size).toBe(3);
      await Promise.all(all.map(p => expect(p.page.getByTestId("nearby-count")).toHaveText("附近 2 人")));
      const pos = latest(a).pos;
      const tileCenter = pos;
      notes.push("A 初始位置 " + JSON.stringify(pos) + " 所在格中心 " + JSON.stringify(tileCenter));
      for (const p of [b, c]) await gather(p, tileCenter, notes);
      atRest = stepCounts();
      await Promise.all(all.map(p => showContacts(p, true)));
    });

    await evidence.stage("M3-2 A 画圈", async notes => {
      await a.page.getByTestId("circle-draw").click();
      const dialog = a.page.getByTestId("circle-draw-dialog");
      await dialog.getByTestId("circle-name-input").fill("验收圈");
      const spent = await evidence.spend(a, "画圈", "/api/v1/social/circle/create", () => dialog.getByTestId("circle-draw-confirm").click());
      circle = CircleSchema.parse(await spent.response.json());
      expect(circle.name).toBe("验收圈");
      expect(circle.creator).toBe(latest(a).account);
      expect(circle.phase.kind).toBe("Proposed");
      notes.push("成功后 " + (spent.readAt - spent.receivedAt) + "ms 读到 MP " + spent.before + " → " + spent.after);
      const deadline = spent.receivedAt + 7000;
      await Promise.all([
        ...all.map(p => expect(visible(p)).toHaveAttribute("data-phase", "Proposed", within(deadline))),
        ...[b, c].map(p => expect(invite(p)).toBeVisible(within(deadline))),
        expect(row(a).getByTestId("circle-phase")).toHaveText(/^待接受\s*\d+s$/, within(deadline)),
      ]);
      await expect(element(a, "minimap-circle", circle)).toHaveCount(1);
      await Promise.all([b, c].map(p => expect(p.page.getByTestId("minimap-circle")).toHaveCount(0)));
      notes.push("三人看到同一 Proposed 圈 " + circle.id + "，圈心 " + JSON.stringify(center()) + "；B/C 均收到邀请且小地图无圈");
      await shot(a, evidence, "proposed");
    });

    await evidence.stage("M3-3 B、C 接受邀请", async notes => {
      const [response] = await Promise.all([
        b.page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/social/circle/respond" && r.request().method() === "POST")
          .then(r => { bAcceptedAt = Date.now(); return r; }),
        invite(b).getByTestId("invitation-accept").click(),
      ]);
      expect(response.status()).toBe(200);
      const formingDeadline = bAcceptedAt + 7000;
      const countdown = row(a).getByTestId("circle-phase");
      await Promise.all([
        ...all.map(p => expect(visible(p)).toHaveAttribute("data-phase", "Forming", within(formingDeadline))),
        expect(countdown).toHaveText(/^凝固中\s*\d+s$/, within(formingDeadline)),
      ]);
      const text = await countdown.innerText();
      const seconds = Number(text.match(/\d+/)?.[0]);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(120);
      notes.push("B 接受 " + utc(bAcceptedAt) + "；三方读到 Forming，A 显示 " + text);
      const [accepted] = await Promise.all([
        c.page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/social/circle/respond" && r.request().method() === "POST"),
        invite(c).getByTestId("invitation-accept").click(),
      ]);
      expect(accepted.status()).toBe(200);
      await Promise.all(all.map(p => expect(row(p).getByTestId("circle-members")).toHaveText("3", { timeout: 7000 })));
      await shot(a, evidence, "forming");
    });

    await evidence.stage("M3-4 原地凝固为黄圈", async notes => {
      const deadline = bAcceptedAt + 140_000;
      await Promise.all(all.map(async p => {
        await expect(visible(p)).toHaveAttribute("data-phase", "Settled", within(deadline));
        notes.push(p.role + " 首次观察到 Settled，距 B 接受 " + (Date.now() - bAcceptedAt) + "ms");
        await Promise.all([
          expect(visible(p)).toHaveAttribute("data-openness", "Closed", within(deadline)),
          expect(row(p).getByTestId("circle-phase")).toHaveText("黄圈·不开放", within(deadline)),
        ]);
      }));
      expect(Date.now() - bAcceptedAt).toBeLessThanOrEqual(140_000);
      expect(stepCounts()).toEqual(atRest);
      await expect(element(a, "minimap-circle", circle)).toHaveAttribute("data-phase", "Settled");
      await shot(a, evidence, "settled");
      await openChat(a, circle);
      const announcement = a.page.getByTestId("message").filter({ has: a.page.getByText("圈凝固为黄圈", { exact: true }) });
      await expect(announcement.getByTestId("message-label")).toHaveText("系统");
    });

    await runChatChecks(a, b, c, circle!, evidence);

    await evidence.stage("M3-8 C 出圈再回圈", async notes => {
      expect(stepCounts()).toEqual(atRest);
      await openChat(c, circle);
      await expect(c.page.getByTestId("chat-input")).toBeEnabled();
      const history = await c.page.getByTestId("message-body").allTextContents();
      expect(history.length).toBeGreaterThanOrEqual(4);
      const cursor = c.wire.statuses.length;
      // The north/south lanes through spawn are walkable. Choose the side clear of A and B.
      const origin = latest(c).pos;
      const southOccupied = [a, b].some(p => latest(p).pos.x === origin.x && latest(p).pos.y > origin.y);
      const outward = southOccupied ? "w" : "s";
      const inward = southOccupied ? "s" : "w";
      await moveUntil(c, outward, pos => distance(pos, center()) > 4.5);
      const outside = c.wire.statuses.slice(cursor).find(s => distance(s.pos, center()) > 4.5)!;
      const outDeadline = outside.at + 3000;
      const input = c.page.getByTestId("chat-input");
      await Promise.all([
        expect(input).toBeDisabled(within(outDeadline)),
        expect(c.page.getByTestId("chat-readonly")).toHaveText("回到圈内才能发言", within(outDeadline)),
      ]);
      expect(Date.now() - outside.at).toBeLessThanOrEqual(3000);
      const messages = await c.page.getByTestId("message-body").allTextContents();
      expect(messages).toEqual(expect.arrayContaining(history));
      notes.push("C 在 " + JSON.stringify(outside.pos) + " 距圈心 " + distance(outside.pos, center()).toFixed(3) + "，圈外可读 " + messages.length + " 条历史");
      await shot(c, evidence, "out-of-circle");
      await moveUntil(c, inward, pos => distance(pos, center()) <= 3.5);
      notes.push("C 返回 " + JSON.stringify(latest(c).pos) + " 距圈心 " + distance(latest(c).pos, center()).toFixed(3));
      await expect(input).toBeEnabled();
      const message = "我回到验收圈了";
      await input.fill(message);
      const sent = await evidence.spend(c, "回圈发言", "/api/v1/chat/send", () => input.press("Enter"));
      const deadline = sent.receivedAt + 7000;
      await openChat(a, circle);
      await expect(a.page.getByTestId("message-body").filter({ hasText: message })).toHaveText(message, within(deadline));
      expect(Date.now() - sent.receivedAt).toBeLessThanOrEqual(7000);
      notes.push("A 已读到 C 的回圈发言，距成功响应 " + (Date.now() - sent.receivedAt) + "ms");
    });

    await evidence.stage("M3-9 收尾", async notes => {
      expect(stepCounts().slice(0, 2)).toEqual(atRest.slice(0, 2));
      await expect(a.page.getByTestId("chat-back").locator("..").getByText(circle.name, { exact: true })).toBeVisible();
      for (const p of all) {
        await showContacts(p, true);
        await expect(row(p)).toHaveAttribute("data-phase", "Settled");
        await expect(row(p).getByTestId("circle-members")).toHaveText("3");
        const states = await p.page.evaluate(() => window.m3ConnectionChanges);
        const connected = states.indexOf("已连接");
        notes.push(p.role + " 连接变化 " + states.join(" → ") + "；WS 连接 " + p.wire.connections + "  次，收到 Status 后关闭 " + p.wire.closes + " 次");
        expect(connected).toBeGreaterThanOrEqual(0);
        expect(states.slice(connected)).toEqual(["已连接"]);
        expect(p.wire.connections).toBeGreaterThanOrEqual(1);
        expect(p.wire.closes).toBe(0);
      }
      await showConversationList(a);
      await expect(circleItem(a, circle).getByTestId("conversation-unread")).toHaveText("0");
      await showContacts(a, true);
      await expect(row(a).getByTestId("circle-unread")).toHaveCount(0);
      notes.push("A 打开圈会话后会话未读数为 0，右栏无未读标记");
    });
  } finally {
    evidence.saveMp();
    await Promise.all(all.map(p => p.context.close()));
  }
});
