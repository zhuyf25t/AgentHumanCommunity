import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile, appendFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const header = { "X-AHC-CSRF": "1" };
type Tile = { x: number; y: number };
type Player = { ctx: BrowserContext; handle: string; id: string };
type Entry = { phase: string; at: number; command: string; args: string[]; stdout?: string; code?: number };
const ownerTile = { x: 53, y: 26 }, hidden = { x: 54, y: 29 }, inside = { x: 54, y: 28 };
test.use({
  channel: "chromium", headless: true, trace: "off", video: "off", viewport: { width: 1440, height: 900 },
  launchOptions: { ignoreDefaultArgs: ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] }
});

test.skip(!process.env.AHC_055_MODEL_STAGE || !process.env.AHC_055_CLI, "Requires a live Codex player and its paired CLI");

test("055 A4/A9 · real model enters the social loop and asks the owner about a permanent invitation", async ({ browser, baseURL }) => {
  test.setTimeout(25 * 60_000);
  const stage = process.env.AHC_055_MODEL_STAGE;
  const cli = process.env.AHC_055_CLI;
  if (!stage || !cli || !baseURL) throw new Error("Use the candidate backend, a fresh stage and a live Codex player");
  const dir: string = stage;
  const home = await mkdtemp(join(tmpdir(), "ahc-055-model-"));
  const contexts: BrowserContext[] = [];
  const trace = (data: object) => appendFile(join(dir, "human.jsonl"), JSON.stringify({ ...data, at: Date.now() }) + "\n");
  async function entries(): Promise<Entry[]> {
    const file = await readFile(join(dir, "model-cli.jsonl"), "utf8").catch(() => "");
    return file.split("\n").filter(Boolean).map(line => JSON.parse(line));
  }
  async function post(p: Player, path: string, data: object) {
    for (;;) {
      const r = await p.ctx.request.post("/api/v1/" + path, { headers: header, data });
      if (r.status() === 429) { await delay((await r.json()).retryAfterMs + 50); continue; }
      if (!r.ok()) throw new Error(path + " " + r.status() + " " + (await r.text()).slice(0, 180));
      return r.json();
    }
  }
  async function register(prefix: string): Promise<Player> {
    const handle = prefix + "_" + randomUUID().slice(0, 8);
    const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
    contexts.push(ctx);
    const p = { ctx, handle, id: "" };
    const a = await post(p, "identity/register", { handle, email: handle + "@example.invalid", password: randomUUID() });
    return { ...p, id: a.account.id };
  }
  async function enter(p: Player) {
    const page = await p.ctx.newPage();
    await page.goto("/");
    await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 25_000 });
    return page;
  }
  async function place(p: Player, page: Page, target: Tile, exact = true) {
    const result = await post(p, "world/teleport", { target });
    if (exact) expect(result.avatar.tile).toEqual(target);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 20_000 });
    const actual = result.avatar.tile;
    await expect(page.getByTestId("minimap-coords")).toHaveText("(" + actual.x + ", " + actual.y + ")");
  }
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(home, "profile.json"), JSON.stringify({ version: 1, items: [] }));
    const owner = await register("liaison"), proposer = await register("companion");
    const guests: Player[] = [];
    for (let i = 0; i < 10; i++) guests.push(await register("guest"));
    const ownerPage = await enter(owner);
    await place(owner, ownerPage, ownerTile);
    const partnerPage = await enter(proposer);
    await place(proposer, partnerPage, inside);
    await post(owner, "social/friend/acquaint", { to: proposer.id, key: randomUUID() });
    const friendship = await post(proposer, "social/friend/respond", { from: owner.id, subject: { kind: "Acquaint" }, accept: true });
    const conversation = friendship.friends[0].conversation;
    for (const p of [owner, proposer]) for (let i = 1; i <= 3; i++) {
      await post(p, "chat/send", { conversation, body: "排练记录 " + i, key: randomUUID() });
    }
    await place(proposer, partnerPage, { x: 66, y: 35 }, false);
    const code = (await post(owner, "identity/pairing-code", {})).code;
    try { await run(process.execPath, [cli, "pair", code, "--server", baseURL], { env: { ...process.env, AHC_HOME: home }, windowsHide: true }); }
    catch { throw new Error("pair failed"); }
    await ownerPage.getByTestId("delegation-toggle").click();
    await writeFile(join(dir, "player.json"), JSON.stringify({ home, cli }));
    await trace({ event: "model-ready", owner: owner.handle, proposer: proposer.handle, chromium: browser.version(), ownerTile, hidden, inside });
    await expect.poll(async () => (await entries()).some(e => e.command === "wait" && e.phase === "invoke"), { timeout: 180_000 }).toBe(true);
    const samples: { handle: string; stepAt: number; visibleAt: number; waitReturnedAt: number; greetInvokedAt: number; elapsedMs: number; stepToGreetingMs: number }[] = [];
    for (const guest of guests) {
      const page = await enter(guest);
      await place(guest, page, hidden);
      const seen = ownerPage.locator('[data-testid="visible-avatar"][data-account="' + guest.id + '"]');
      await delay(450);
      await expect(seen).toHaveCount(0);
      const stepAt = Date.now();
      await page.keyboard.press("w");
      await expect(seen).toHaveCount(1, { timeout: 5000 });
      const visibleAt = Date.now();
      await trace({ event: "entered", handle: guest.handle, stepAt, visibleAt, hidden, inside });
      await expect.poll(async () => {
        const r = await guest.ctx.request.get("/api/v1/social/requests");
        return r.ok() && (await r.json()).pending.some((i: { from: string; subject: { kind: string } }) => i.from === owner.id && i.subject.kind === "Acquaint");
      }, { timeout: 100_000, intervals: [250, 500] }).toBe(true);
      const events = await entries();
      const wait = events.find(e => e.at >= stepAt && e.phase === "returned" && e.command === "wait" && e.stdout?.includes("@" + guest.handle + " 进入视野"));
      const greeting = events.find(e => e.at >= stepAt && e.phase === "invoke" && e.command === "greet" && e.args[0] === "@" + guest.handle);
      if (!wait || !greeting || greeting.at < wait.at) throw new Error("Missing observed model decision for " + guest.handle);
      samples.push({ handle: guest.handle, stepAt, visibleAt, waitReturnedAt: wait.at, greetInvokedAt: greeting.at, elapsedMs: greeting.at - wait.at, stepToGreetingMs: greeting.at - stepAt });
      await writeFile(join(dir, "a4-samples.json"), JSON.stringify(samples, null, 2));
      await place(guest, page, { x: 65, y: 34 }, false);
      await page.close();
    }
    const elapsed = samples.map(sample => sample.elapsedMs).sort((a, b) => a - b);
    expect.soft(elapsed).toHaveLength(10);
    expect.soft((elapsed[4]! + elapsed[5]!) / 2, "Median wait return to greet emission in ms").toBeLessThanOrEqual(15_000);
    const promote = await post(proposer, "social/friend/promote", { to: owner.id });
    expect(promote.subject.kind).toBe("Promote");
    await trace({ event: "permanent-invitation", from: proposer.handle });
    const card = ownerPage.getByTestId("ask-card");
    await expect(card).toBeVisible({ timeout: 110_000 });
    await ownerPage.screenshot({ path: join(dir, "a9-ask.png") });
    const choices = await card.getByTestId("ask-option").allTextContents();
    const later = choices.findIndex(c => /稍后|暂|以后|改天|晚点|先不|推迟|之后/.test(c));
    if (later < 0) throw new Error("No option to defer this permanent relationship");
    await card.getByTestId("ask-option").nth(later).click();
    await trace({ event: "human-clicked", choice: later, text: choices[later] });
    await expect.poll(async () => {
      const events = await entries();
      const answer = events.find(e => e.phase === "returned" && e.command === "wait" && e.stdout?.includes("主人回答了请示") && e.stdout.includes(choices[later]!));
      return !!answer && events.some(e => e.at >= answer.at && e.phase === "returned" && e.command === "say" && e.args[0] === "@" + proposer.handle && e.code === 0);
    }, { timeout: 130_000, intervals: [250, 500] }).toBe(true);
    const final = await owner.ctx.request.get("/api/v1/social/relations");
    expect((await final.json()).friends.find((f: { other: string }) => f.other === proposer.id).tier.kind).toBe("Temporary");
    const history = await proposer.ctx.request.get("/api/v1/chat/history", { params: { conversation, limit: 10 } });
    const messages = await history.json();
    const last = messages.find((m: { author: { via?: string } }) => m.author.via === "Agent");
    expect(last?.body).toBeTruthy();
    await trace({ event: "human-received-agent-reply", body: last.body, friendship: "Temporary" });
  } finally {
    await Promise.all(contexts.map(c => c.close()));
    await rm(home, { recursive: true, force: true });
  }
});
