import { chromium, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ActorSchema, CircleSchema, ClientFrameSchema, RelationsSchema, ServerFrameSchema, type Circle, type GameRules, type Facing, type Tile } from "../src/infrastructure/contract";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({ browserName: "chromium", viewport, launchOptions: {
  channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded,
} });

type Role = "A" | "B" | "C" | "D";
type Status = { at: number; pos: Tile; mp: number; account: string };
type Wire = { statuses: Status[]; steps: Facing[]; changedCircles: Set<string>; rules?: GameRules };
type Player = { role: Role; page: Page; context: BrowserContext; wire: Wire; handle: string };
type Stage = { name: string; start: number; end?: number; result: string; hud?: number; details: string[] };
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const within = (deadline: number) => ({ timeout: Math.max(1, deadline - Date.now()) });
const utc = (ms: number) => new Date(ms).toISOString();
const distance = (a: Tile, b: Tile) => Math.hypot(a.x - b.x, a.y - b.y);
const latest = (p: Player) => p.wire.statuses.at(-1)!;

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
  phase = "setup";
  stages: Stage[] = [];
  statusFile: string;
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    this.statusFile = join(dir, "r1-circle-status.tsv");
    writeFileSync(this.statusFile, "utc\tphase\trole\tevent\tx\ty\tserver_mp\tdetails\n");
  }
  event(at: number, role: Role, kind: string, pos?: Tile, mp?: number, details = "") {
    appendFileSync(this.statusFile, [utc(at), this.phase, role, kind, pos?.x, pos?.y, mp, details].join("\t") + "\n");
  }
  save(a: Player) {
    const header = "stage\tresult\tstart_utc\tend_utc\telapsed_ms\tA_HUD_MP\tnext_A_Status_utc\tnext_A_Status_MP\tgap_ms\tdetails";
    const rows = this.stages.map(s => {
      const next = s.end === undefined ? undefined : a.wire.statuses.find(status => status.at > s.end!);
      return [s.name, s.result, utc(s.start), s.end && utc(s.end), s.end && s.end - s.start, s.hud,
        next && utc(next.at), next?.mp, next && next.at - s.end!, s.details.join(" | ")].join("\t");
    });
    writeFileSync(join(this.dir, "r1-circle-steps.tsv"), [header, ...rows].join("\n") + "\n");
  }
  async stage(a: Player, name: string, run: (notes: string[]) => Promise<void>) {
    const row: Stage = { name, result: "running", start: Date.now(), details: [] };
    this.phase = name;
    this.stages.push(row);
    this.save(a);
    await test.step(name, async () => {
      try {
        await run(row.details);
        row.hud = await hudMp(a.page);
        row.result = "passed";
      } catch (error) {
        row.result = "failed";
        row.hud = await hudMp(a.page).catch(() => undefined);
        throw error;
      } finally {
        row.end = Date.now();
        this.save(a);
        console.log(`${name}: ${row.result} ${row.end - row.start}ms; A HUD MP=${row.hud ?? "unavailable"}; ${row.details.join(" | ")}`);
      }
    });
  }
}

async function player(browser: Browser, role: Role, origin: string, evidence: Evidence): Promise<Player> {
  const context = await browser.newContext({ baseURL: origin, viewport });
  await context.addInitScript(() => performance.setResourceTimingBufferSize(4096));
  const page = await context.newPage();
  const wire: Wire = { statuses: [], steps: [], changedCircles: new Set() };
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.host !== new URL(origin).host || url.pathname !== "/ws") return;
    socket.on("framereceived", ({ payload }) => {
      const frame = ServerFrameSchema.parse(JSON.parse(payload.toString()));
      if (frame.kind === "Welcome") wire.rules = frame.info.rules;
      if (frame.kind === "Relay" && frame.event.kind === "Social" && frame.event.event.kind === "CircleChanged") {
        wire.changedCircles.add(frame.event.event.circle.id);
      }
      if (frame.kind === "Relay" && frame.event.kind === "Chat") {
        evidence.event(Date.now(), role, "Chat", undefined, undefined, frame.event.event.message.body);
      }
      if (frame.kind !== "Status") return;
      const status = { at: Date.now(), pos: frame.self.avatar.tile, mp: frame.self.mp, account: frame.self.avatar.accountId };
      wire.statuses.push(status);
      evidence.event(status.at, role, "Status", status.pos, status.mp);
    });
    socket.on("framesent", ({ payload }) => {
      const frame = ClientFrameSchema.parse(JSON.parse(payload.toString()));
      if (frame.kind !== "Walk") return;
      wire.steps.push(frame.dir);
      evidence.event(Date.now(), role, "Walk", undefined, undefined, frame.dir);
    });
  });
  return { role, page, context, wire, handle: "circ_" + randomBytes(5).toString("hex") };
}

async function enter(p: Player) {
  const { page, handle } = p;
  const registration = await p.context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" }, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(registration.status()).toBe(200);
  const actor = ActorSchema.parse(await registration.json());
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  await expect(page.getByTestId("world-canvas")).toBeVisible();
  await expect.poll(() => latest(p)?.account).toBe(actor.account.id);
  const { x, y } = latest(p).pos;
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${x}, ${y})`);
  expect(await page.evaluate(() => [innerWidth, innerHeight, document.visibilityState])).toEqual([1440, 900, "visible"]);
}

async function hudMp(page: Page) {
  const raw = await page.getByTestId("mp-value").innerText({ timeout: 1000 });
  const m = /^(\d+)\s*\/\s*\d+$/.exec(raw.trim());
  if (!m) throw new Error("无法读取 HUD MP：" + raw);
  return Number(m[1]);
}

async function ledgerReading(p: Player) {
  const rules = p.wire.rules;
  if (!rules) throw new Error("未收到 Welcome 中的规则");
  return p.page.evaluate(async ({ mpMax, mpRegenPerSec }) => {
    const resource = performance.getEntriesByType("resource").filter(e => new URL(e.name).pathname === "/src/shared/stores/mpStore.ts").at(-1);
    if (!resource) throw new Error("当前页面未加载 MP 账本");
    const { getMpLedgerSnap } = await import(resource.name) as typeof import("../src/shared/stores/mpStore");
    const ledger = getMpLedgerSnap();
    if (!ledger) throw new Error("当前页面未收到 MP 快照");
    const at = Date.now();
    const estimate = Math.max(0, Math.min(mpMax, ledger.base + (at - ledger.baseAt) / 1000 * mpRegenPerSec - ledger.spent));
    const hud = document.querySelector('[data-testid="mp-value"]')?.textContent;
    return { at, hud, estimate, ...ledger };
  }, rules);
}

/** 按住方向键走一段。默认按 2.5 秒；给了 into 就一直按到本地坐标（小地图坐标）进入 into 圈内再松开——
 *  机器忙时页面会卡顿、Walk 帧挤在一起，固定时长走不回原处（r20 查明），按位置松键则与快慢无关。 */
async function walk(p: Player, key: "a" | "d", evidence: Evidence, into?: { center: { x: number; y: number }; radius: number }) {
  const { page } = p;
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.visibilityState)).toBe("visible");
  await page.getByTestId("world-canvas").focus();
  const before = latest(p);
  const ledger = await ledgerReading(p);
  const cursor = p.wire.statuses.length;
  const start = Date.now();
  evidence.event(ledger.at, p.role, "pre_walk_ledger", before.pos, undefined, JSON.stringify(ledger));
  await page.keyboard.down(key);
  try {
    if (!into) await delay(2500);
    else await page.waitForFunction(({ center, radius }) => {
      const m = /^\((\d+), (\d+)\)$/.exec(document.querySelector('[data-testid="minimap-coords"]')?.textContent ?? "");
      return m !== null && Math.hypot(Number(m[1]) - center.x, Number(m[2]) - center.y) <= radius;
    }, into, { polling: "raf", timeout: 10_000 });
  } finally { await page.keyboard.up(key); }
  const releasedAt = Date.now();
  await expect.poll(() => p.wire.statuses.length).toBeGreaterThan(cursor);
  const moved = () => p.wire.statuses.slice(cursor).find(status => distance(before.pos, status.pos) > 0);
  await expect.poll(() => Boolean(moved())).toBe(true);
  const first = moved()!;
  expect(distance(before.pos, first.pos)).toBeGreaterThan(0);
  const delta = first.mp - ledger.estimate;
  const details = `key=${key} pre_ledger_utc=${utc(ledger.at)} pre_hud=${ledger.hud} pre_estimate=${ledger.estimate} first_status_utc=${utc(first.at)} first_server_mp=${first.mp} delta=${delta} from_keydown_ms=${first.at - start}`;
  evidence.event(first.at, p.role, "first_movement_Status_comparison", first.pos, first.mp, details);
  return { details, releasedAt };
}

function element(p: Player, testId: string, circle: Circle) {
  return p.page.locator(`[data-testid="${testId}"][data-circle="${circle.id}"]`);
}
function circleItem(p: Player, circle: Circle) {
  return p.page.locator(`[data-testid="conversation-item"][data-channel="InCircle"][data-conversation="${circle.conversation}"]`);
}
async function openDock(page: Page) {
  const toggle = page.getByTestId("chat-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}
async function showContacts(page: Page) {
  await openDock(page);
  const tab = page.getByTestId("chat-contacts");
  if (await tab.getAttribute("aria-pressed") !== "true") await tab.click();
  const back = page.getByTestId("chat-back");   // 会话在通讯录里打开时，返回才看到列表
  if (await back.isVisible()) await back.click();
  await expect(page.getByTestId("chat-contacts-view")).toBeVisible();
}
async function showConversations(page: Page) {
  await openDock(page);
  const tab = page.getByTestId("chat-contacts");
  if (await tab.getAttribute("aria-pressed") === "true") await tab.click();
  const back = page.getByTestId("chat-back");
  if (await back.isVisible()) await back.click();
}
async function openChat(p: Player, circle: Circle) {
  await showConversations(p.page);
  const item = circleItem(p, circle);
  await expect(item).toContainText("测试圈");
  await item.click();
  await expect(p.page.getByTestId("chat-back")).toBeVisible();
  await expect(p.page.getByTestId("chat-dock").getByText(circle.name, { exact: true })).toBeVisible();
  await expect(p.page.getByTestId("chat-input")).toBeVisible();
}
async function shot(p: Player, evidence: Evidence, name: string) {
  await p.page.bringToFront();
  await p.page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await p.page.screenshot({ path: join(evidence.dir, "r1-" + name + ".png"), fullPage: true, timeout: 15_000 });
}
function humanMessage(p: Player, text: string, deadline: number) {
  const row = p.page.getByTestId("message").filter({ has: p.page.getByText(text, { exact: true }) });
  return expect(row.getByTestId("message-label")).toHaveText("人类", within(deadline));
}

test("四人画圈、凝固、开放加入、圈聊与离圈只读", async ({ browser, baseURL }, info) => {
  test.setTimeout(360_000);
  if (!baseURL) throw new Error("缺少 Vite baseURL");
  const evidence = new Evidence(process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("circles"));
  const origin = new URL(baseURL).origin;
  const [a, b, c, d] = await Promise.all([
    player(browser, "A", origin, evidence), player(browser, "B", origin, evidence),
    player(browser, "C", origin, evidence), player(browser, "D", origin, evidence),
  ]);
  const all = [a, b, c, d];
  let circle: Circle;
  let cAcceptedAt = 0;
  const row = (p: Player) => element(p, "circle-row", circle);
  const visible = (p: Player) => element(p, "visible-circle", circle);
  const marker = (p: Player) => p.page.getByTestId("minimap").locator(`[data-testid="minimap-circle"][data-circle="${circle.id}"]`);
  const invite = (p: Player) => p.page.locator(`[data-testid="invitation-prompt"][data-subject="ToCircle"][data-circle="${circle.id}"]`);
  const banner = (p: Player) => element(p, "circle-banner", circle);
  const center = () => ({ x: circle.center.x, y: circle.center.y });
  const inside = (p: Player) => distance(latest(p).pos, center()) <= p.wire.rules!.circleRadius;
  const members = (p: Player, n: number) => expect(row(p).getByTestId("circle-members")).toHaveText(String(n), { timeout: 7000 });
  const send = async (p: Player, text: string) => {
    const input = p.page.getByTestId("chat-input");
    await expect(input).toBeEnabled();
    await input.fill(text);
    const start = Date.now();
    await input.press("Enter");
    return start;
  };
  const readOnly = async (p: Player) => {
    await expect(p.page.getByTestId("chat-input")).toBeDisabled();
    await expect(p.page.getByTestId("chat-readonly")).toHaveText("回到圈内才能发言");
  };

  try {
    await evidence.stage(a, "① 四人进入、D 离开", async notes => {
      notes.push(await checkBrowser(browser));
      // Enter in order so A claims the map spawn and D can leave along the north lane.
      for (const p of [a, d, b, c]) await enter(p);
      expect(new Set(all.map(p => latest(p).account)).size).toBe(4);
      expect(latest(a).pos).toEqual({ x: 61, y: 35 });
      const spawns = all.map(p => `${latest(p).pos.x},${latest(p).pos.y}`);
      expect(new Set(spawns).size).toBe(4);
      notes.push("服务端出生点 A/B/C/D=" + spawns.join(" | "));
      for (const p of [b, c, d]) expect(distance(latest(p).pos, latest(a).pos)).toBeLessThanOrEqual(a.wire.rules!.circleRadius);
      notes.push((await walk(d, "d", evidence)).details);
      await expect.poll(() => distance(latest(d).pos, latest(a).pos)).toBeGreaterThan(a.wire.rules!.circleRadius);
      await expect(d.page.getByTestId("minimap-circle")).toHaveCount(0);
      notes.push("D 移动后的服务端 A/D 距离=" + distance(latest(d).pos, latest(a).pos));
    });

    await evidence.stage(a, "② 画圈、扣费与邀请", async notes => {
      await a.page.getByTestId("circle-draw").click();
      const dialog = a.page.getByTestId("circle-draw-dialog");
      await dialog.getByTestId("circle-name-input").fill("测试圈");
      const confirm = dialog.getByTestId("circle-draw-confirm");
      await expect(confirm).toBeEnabled();
      const start = Date.now();
      let actualHud = NaN, spendAt = 0, respondedAt = 0;
      const [response] = await Promise.all([
        a.page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/social/circle/create" && r.request().method() === "POST")
          .then(r => { respondedAt = Date.now(); return r; }),
        expect.poll(async () => {
          // 2 核机器上 4 个页面，点击后主线程偶尔卡过 1 秒：单次读数超时只算没读到，继续轮询（r28）。
          actualHud = await hudMp(a.page).catch(() => NaN);
          if (actualHud <= 86) spendAt = Date.now();
          return actualHud;
        }, { ...within(start + 5000), intervals: [25, 50, 100] }).toBeLessThanOrEqual(86),
        confirm.click(),
      ]);
      expect(response.status()).toBe(200);
      circle = CircleSchema.parse(await response.json());
      expect(circle.name).toBe("测试圈");
      expect(circle.creator).toBe(latest(a).account);
      expect(circle.phase.kind).toBe("Proposed");
      notes.push(`扣费 HUD=${actualHud}，${spendAt - start}ms；服务器回复 ${respondedAt - start}ms；circle=${circle.id}`);
      await showContacts(a.page);
      await Promise.all([
        expect(visible(a)).toHaveAttribute("data-phase", "Proposed"),
        expect(row(a)).toHaveAttribute("data-phase", "Proposed"),
        ...[b, c].map(p => expect(invite(p)).toBeVisible(within(start + 7000))),
        (async () => {
          // The same circle's committed event proves D has fresh world data before checking its invitations.
          await expect.poll(() => d.wire.changedCircles.has(circle.id), { timeout: 8000 }).toBe(true);
          const response = await d.context.request.get("/api/v1/social/relations");
          expect(response.status()).toBe(200);
          const relations = RelationsSchema.parse(await response.json());
          expect(relations.incoming.some(i => i.subject.kind === "ToCircle" && i.subject.circle === circle.id)).toBe(false);
          await expect(invite(d)).toHaveCount(0);
          await expect(visible(d)).toHaveAttribute("data-phase", "Proposed");
          await expect(marker(d)).toHaveCount(0);
        })(),
      ]);
      await shot(a, evidence, "draw");
    });

    await evidence.stage(a, "③ B、C 接受", async notes => {
      const start = Date.now();
      await invite(b).getByTestId("invitation-accept").click();
      await expect(row(a)).toHaveAttribute("data-phase", "Forming", within(start + 7000));
      const phase = row(a).getByTestId("circle-phase");
      await expect(phase).toHaveText(/^凝固中\s*\d+s$/, within(start + 7000));
      const countdown = Number((await phase.innerText()).match(/\d+/)![0]);
      expect(countdown).toBeGreaterThan(0);
      expect(countdown).toBeLessThanOrEqual(120);
      notes.push(`B 接受到 A 显示 Forming=${Date.now() - start}ms，剩余 ${countdown}s`);
      const [accepted] = await Promise.all([
        c.page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/social/circle/respond" && r.request().method() === "POST")
          .then(r => { cAcceptedAt = Date.now(); return r; }),
        invite(c).getByTestId("invitation-accept").click(),
      ]);
      expect(accepted.status()).toBe(200);
      await members(a, 3);
      await expect(visible(a)).toHaveAttribute("data-phase", "Forming");
      await shot(a, evidence, "forming");
    });

    await evidence.stage(a, "④ 三人原地等待凝固", async notes => {
      await expect(row(a)).toHaveAttribute("data-phase", "Settled", within(cAcceptedAt + 140_000));
      notes.push(`C 接受响应 UTC=${utc(cAcceptedAt)}；A 首次读到 Settled 距接受=${Date.now() - cAcceptedAt}ms`);
      await expect(row(a).getByTestId("circle-phase")).toHaveText("黄圈·不开放");
      await Promise.all([a, b, c].map(p => expect(visible(p)).toHaveAttribute("data-phase", "Settled", { timeout: 7000 })));
      expect([a, b, c].map(p => p.wire.steps.length)).toEqual([0, 0, 0]);
      await expect(marker(a)).toHaveAttribute("data-phase", "Settled");
      const you = a.page.getByTestId("minimap-you");
      const circleMarker = marker(a);
      await Promise.all([expect(you).toBeVisible(), expect(circleMarker).toBeVisible()]);
      const [playerBox, circleBox] = await Promise.all([you.boundingBox(), circleMarker.boundingBox()]);
      if (!playerBox || !circleBox) throw new Error("小地图标记缺少可见矩形");
      const centerDx = playerBox.x + playerBox.width / 2 - (circleBox.x + circleBox.width / 2);
      const centerDy = playerBox.y + playerBox.height / 2 - (circleBox.y + circleBox.height / 2);
      const overlapWidth = Math.max(0, Math.min(playerBox.x + playerBox.width, circleBox.x + circleBox.width) - Math.max(playerBox.x, circleBox.x));
      const overlapHeight = Math.max(0, Math.min(playerBox.y + playerBox.height, circleBox.y + circleBox.height) - Math.max(playerBox.y, circleBox.y));
      const exposedArea = circleBox.width * circleBox.height - overlapWidth * overlapHeight;
      notes.push(`小地图玩家=${playerBox.width}×${playerBox.height}px 圈=${circleBox.width}×${circleBox.height}px 中心偏差=(${centerDx},${centerDy})px 圈露出=${exposedArea}px²`);
      expect(centerDx).toBeCloseTo(0, 1);
      expect(centerDy).toBeCloseTo(0, 1);
      expect(exposedArea).toBeGreaterThanOrEqual(1);
      await expect(marker(d)).toHaveCount(0);
      await shot(a, evidence, "settled");
    });

    await evidence.stage(a, "⑤ A 开放黄圈", async () => {
      await row(a).getByTestId("circle-menu").click();
      const action = row(a).getByTestId("circle-openness");
      await expect(action).toHaveText("设为开放");
      const start = Date.now();
      await action.click();
      await expect(row(a).getByTestId("circle-phase")).toHaveText("黄圈·开放", within(start + 7000));
    });

    await evidence.stage(a, "⑥ D 返回并加入", async notes => {
      await expect(marker(d)).toHaveCount(0);
      expect(inside(d)).toBe(false);
      // 走到圈内留一格余量（与服务端 BodyPlanner 的 radius - 1 一致），松键后的最后一步也不会出圈。
      const movement = await walk(d, "a", evidence, { center: center(), radius: d.wire.rules!.circleRadius - 1 });
      notes.push(movement.details);
      const returned = movement.releasedAt;
      await expect(banner(d)).toHaveAttribute("data-kind", "joinable", within(returned + 4000));
      // 横幅按本地位置判断，服务端 Status 在忙时会晚几秒（r20 实测约 3 秒）。
      await expect.poll(() => inside(d), within(returned + 8000)).toBe(true);
      await expect(marker(d)).toHaveCount(0);
      await shot(d, evidence, "join");
      await banner(d).getByTestId("circle-join").click();
      await showContacts(d.page);
      await Promise.all([expect(row(d)).toBeVisible(), expect(banner(d)).toHaveAttribute("data-kind", "member"),
        expect(marker(d)).toHaveAttribute("data-phase", "Settled")]);
    });

    await evidence.stage(a, "⑦ B 发送圈聊", async notes => {
      await Promise.all(all.map(p => openChat(p, circle)));
      for (const p of all) {
        const first = p.page.getByTestId("message").first();
        await expect(first).toHaveAttribute("data-seq", "1");
        await expect(first.getByTestId("message-label")).toHaveText("系统");
        // r19：服务端原文在 data-raw；显示时自己的 handle 换成「你」。
        await expect(first.getByTestId("message-body")).toHaveAttribute("data-raw", a.handle + " 画了一个圈「测试圈」");
        if (p === a) await expect(first.getByTestId("message-body")).toHaveText("你画了一个圈「测试圈」");
      }
      const start = await send(b, "大家好");
      await Promise.all([a, c, d].map(p => humanMessage(p, "大家好", start + 5000)
        .catch(async (error: Error) => {
          const asked = Date.now();
          const dom = await p.page.evaluate(() => ({
            bodies: Array.from(document.querySelectorAll('[data-testid="message"]')).map(m => m.textContent?.slice(0, 40)),
            open: document.querySelector('[data-testid="chat-dock"]')?.textContent?.slice(0, 80),
          })).catch((e: Error) => e.message);
          throw new Error(`${p.role} 没看到“大家好”（页面 ${Date.now() - asked}ms 回应：${JSON.stringify(dom)}）：${error.message}`);
        })));
      notes.push(`A/C/D 均看到“大家好”与人类标签，${Date.now() - start}ms`);
      await humanMessage(b, "大家好", Date.now() + 5000);
      await shot(b, evidence, "circle-chat");
    });

    await evidence.stage(a, "⑧ C 离圈后只读", async notes => {
      notes.push((await walk(c, "d", evidence)).details);
      await expect.poll(() => inside(c)).toBe(false);
      await readOnly(c);
      await shot(c, evidence, "out-of-circle");
    });

    await evidence.stage(a, "⑨ D 发言并退出", async () => {
      const text = "我还在圈里，向圈外的朋友问好";
      const sentAt = await send(d, text);
      await humanMessage(c, text, sentAt + 5000);
      await readOnly(c);
      await showConversations(d.page);
      await expect(circleItem(d, circle)).toBeVisible();
      await showContacts(d.page);
      await row(d).getByTestId("circle-menu").click();
      await row(d).getByTestId("circle-leave").click();
      await row(d).getByTestId("confirm-ok").click();
      await expect(row(d)).toHaveCount(0);
      await showConversations(d.page);
      await expect(circleItem(d, circle)).toHaveCount(0);
      await showContacts(a.page);
      await members(a, 3);
      expect(a.wire.steps).toHaveLength(0);
      expect(b.wire.steps).toHaveLength(0);
    });

    await evidence.stage(a, "附加 创建者走出圈后同样只读", async notes => {
      await openChat(a, circle);
      await expect(a.page.getByTestId("chat-input")).toBeEnabled();
      notes.push((await walk(a, "d", evidence)).details);
      await expect.poll(() => inside(a)).toBe(false);
      await readOnly(a);
    });
  } finally {
    evidence.save(a);
    await Promise.all(all.map(p => p.context.close()));
  }
});
