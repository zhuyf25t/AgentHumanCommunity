import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ActorSchema, type ServerFrame } from "../src/infrastructure/contract";

const ignored = [
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
test.use({ browserName: "chromium", launchOptions: { ignoreDefaultArgs: ignored } });

const duration = 60_000;
const period = 100;
type Step = { slot: number; x: number; sent: number; rtt?: number; inWindow?: boolean; reply: "pending" | "status" | "missing" | "correction" };
type Roster = { at: number; count: number; mask: number };
type BotStats = {
  pilot: boolean; initial: boolean; open: boolean; closeCode: number | null;
  steps: Step[]; rosters: Roster[]; status: number; correction: number; gone: number;
  unexpectedStatus: number; mismatchStatus: number; errors: string[]; visibility: string[];
};
type Client = {
  start: (origin: number) => void;
  read: () => BotStats;
};
declare global {
  interface Window {
    m2Bot: Client;
    m2ObserverVisibility: { at: number; state: string }[];
  }
}

async function player(browser: Browser, baseURL: string, contexts: BrowserContext[]) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  contexts.push(context);
  const handle = "load_" + randomBytes(6).toString("hex");
  const response = await context.request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" },
    data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(response.status()).toBe(200);
  const id = ActorSchema.parse(await response.json()).account.id;
  return { handle, id, page: await context.newPage() };
}

// Runs entirely inside the JSON document. The socket and the send/receive timestamps share a clock.
function installBot(config: { id: string; ids: string[]; index: number; period: number; duration: number }) {
  const now = () => performance.timeOrigin + performance.now();
  let origin = Infinity;
  let nextResponse = 0;
  let xTenths = 615;
  let direction = config.index % 2 === 0 ? 1 : -1;
  const bit = new Map(config.ids.map((id, i) => [id, 1 << i]));
  const stats: BotStats = {
    pilot: false, initial: false, open: false, closeCode: null, steps: [], rosters: [],
    status: 0, correction: 0, gone: 0, unexpectedStatus: 0, mismatchStatus: 0, errors: [],
    visibility: [document.visibilityState],
  };
  document.addEventListener("visibilitychange", () => stats.visibility.push(document.visibilityState));
  const ws = new WebSocket(location.origin.replace("http", "ws") + "/ws");
  ws.onopen = () => { stats.open = true; };
  ws.onclose = e => { stats.closeCode = e.code; };
  ws.onerror = () => stats.errors.push("WebSocket error");
  ws.onmessage = e => {
    const elapsed = now() - origin;
    const during = elapsed >= 0 && elapsed < config.duration;
    try {
      const frame: ServerFrame = JSON.parse(e.data);
      if (frame.kind === "Welcome") stats.pilot = frame.role === "Pilot";
      if (frame.kind === "Status" && !stats.initial) {
        const a = frame.self.avatar;
        if (a.accountId !== config.id || a.pos.x !== 61.5 || a.pos.y !== 35.5) {
          stats.errors.push("unexpected initial avatar or spawn");
        }
        stats.initial = true;
        return;
      }
      if (during) {
        if (frame.kind === "Status") stats.status++;
        if (frame.kind === "Correction") stats.correction++;
        if (frame.kind === "Gone") stats.gone++;
        if (frame.kind === "Roster") {
          let mask = 0;
          for (const avatar of frame.avatars) mask |= bit.get(avatar.accountId) ?? 0;
          stats.rosters.push({ at: elapsed, count: frame.avatars.length, mask });
        }
      }
      // Status frames in the drain interval can complete an outstanding latency measurement;
      // they never increase the 60-second frame counts. A Correction consumes its FIFO request.
      if (elapsed >= 0 && (frame.kind === "Status" || frame.kind === "Correction")) {
        const first = stats.steps[nextResponse];
        if (frame.kind === "Correction") {
          if (first) { first.reply = "correction"; nextResponse++; }
          return;
        }
        if (!first) { stats.unexpectedStatus++; return; }
        const avatar = frame.self.avatar;
        if (avatar.accountId !== config.id || avatar.pos.y !== 35.5) { stats.mismatchStatus++; return; }
        // Replies preserve WebSocket order. Use the earliest outstanding matching position,
        // so an omitted Status does not shift every subsequent latency to its predecessor.
        let index = nextResponse;
        while (index < stats.steps.length && Math.abs(stats.steps[index]!.x - avatar.pos.x) >= 1e-8) index++;
        if (index === stats.steps.length) { stats.mismatchStatus++; return; }
        while (nextResponse < index) stats.steps[nextResponse++]!.reply = "missing";
        const step = stats.steps[nextResponse++]!;
        step.reply = "status";
        step.inWindow = during;
        step.rtt = elapsed - step.sent;
      }
    } catch { stats.errors.push("invalid server frame"); }
  };

  function schedule(slot: number) {
    if (slot * config.period >= config.duration) return;
    setTimeout(() => {
      const elapsed = now() - origin;
      if (elapsed < slot * config.period) { schedule(slot); return; }
      if (elapsed >= config.duration || ws.readyState !== WebSocket.OPEN) return;
      // Never manufacture a burst to fill slots lost to timer throttling. The evidence
      // retains each slot number, and the workload check fails if any of the 600 are absent.
      const actualSlot = Math.floor(elapsed / config.period);
      if (xTenths === 585) direction = 1;
      if (xTenths === 645) direction = -1;
      xTenths += 2 * direction;
      const pos = { x: xTenths / 10, y: 35.5 };
      ws.send(JSON.stringify({ kind: "Step", pos }));
      stats.steps.push({ slot: actualSlot, x: pos.x, sent: elapsed, reply: "pending" });
      schedule(actualSlot + 1);
    }, Math.max(0, origin + slot * config.period - now()));
  }

  window.m2Bot = {
    start(at) { origin = at; schedule(0); },
    read() { return stats; },
  };
}

function quantile(sorted: number[], fraction: number): number {
  return sorted[Math.ceil(sorted.length * fraction) - 1] ?? Infinity;
}

test("L1–L6 十名玩家连续步行六十秒，同场观察者每五秒采样", async ({ browser, baseURL }, info) => {
  test.setTimeout(180_000);
  const path = (name: string) => process.env.AHC_E2E_EVIDENCE_DIR
    ? join(process.env.AHC_E2E_EVIDENCE_DIR, name) : info.outputPath(name);
  const statsFile = path("r1-load-stats.txt");
  mkdirSync(dirname(statsFile), { recursive: true });
  const contexts: BrowserContext[] = [];
  const bots: Awaited<ReturnType<typeof player>>[] = [];
  const ids: string[] = [];
  const failures: string[] = [];
  const workloadFailures: string[] = [];
  const samples: { target: number; at: number; connection: string; nearby: string; visibility: string }[] = [];
  const lines = [`Chromium ${browser.version()} headless, viewport 1440x900, ignored ${ignored.join(" ")}`,
    "duration_ms=60000 period_ms=100 slots_per_bot=600; timestamps relative to common start; quantiles nearest rank",
    "L2 uses matching Status received in [0,60000) / Steps sent. RTT uses ordered matching account and coordinates, including outstanding replies during drain. Unanswered requests have no measured RTT."];
  let observer: Page | undefined;
  let start = 0;
  try {
    if (!baseURL) throw new Error("缺少本机 Vite 地址");
    const viewer = await player(browser, baseURL, contexts);
    observer = viewer.page;
    await observer.goto("/");
    await expect(observer.getByTestId("connection-state")).toHaveText("已连接", { timeout: 20_000 });
    // Register outside the timed workload. Open all ten browser WebSockets together.
    for (let i = 0; i < 10; i++) bots.push(await player(browser, baseURL, contexts));
    ids.push(...bots.map(bot => bot.id), viewer.id);
    expect(new Set(ids).size).toBe(11);
    await Promise.all(bots.map(async ({ page, id }, index) => {
      const response = await page.goto("/api/v1/world/info");
      expect(response?.status()).toBe(200);
      await page.evaluate(installBot, { id, ids, index, period, duration });
      await page.waitForFunction(() => {
        const state = window.m2Bot.read();
        return state.closeCode !== null || (state.pilot && state.initial);
      }, undefined, { timeout: 15_000, polling: 100 });
      const ready = await page.evaluate(() => window.m2Bot.read());
      expect(ready.closeCode).toBeNull();
      expect(ready.errors).toEqual([]);
    }));
    await observer.bringToFront();
    await expect.poll(() => observer!.evaluate(() => document.visibilityState)).toBe("visible");
    await observer.evaluate(() => {
      window.m2ObserverVisibility = [];
      const record = () => window.m2ObserverVisibility.push({
        at: performance.timeOrigin + performance.now(), state: document.visibilityState,
      });
      record();
      document.addEventListener("visibilitychange", record);
    });
    start = Date.now() + 1000;
    await Promise.all(bots.map(bot => bot.page.evaluate(at => window.m2Bot.start(at), start)));
    lines.push(`common_start_utc=${new Date(start).toISOString()}`);
    for (let target = 5000; target <= duration; target += 5000) {
      await new Promise(resolve => setTimeout(resolve, Math.max(0, start + target - Date.now())));
      // Read both live HUD fields once, including a wrong or absent value at the sampling instant.
      const reading = await observer.evaluate(() => ({
        time: performance.timeOrigin + performance.now(),
        connection: document.querySelector('[data-testid="connection-state"]')?.textContent ?? "<missing>",
        nearby: document.querySelector('[data-testid="nearby-count"]')?.textContent ?? "<missing>",
        visibility: document.visibilityState,
      }));
      samples.push({ target, at: reading.time - start, connection: reading.connection,
        nearby: reading.nearby, visibility: reading.visibility });
    }
    await new Promise(resolve => setTimeout(resolve, Math.max(0, start + duration + 1050 - Date.now())));
  } catch (e) {
    failures.push("setup/measurement: " + (e instanceof Error ? e.message : String(e)));
  } finally {
    const check = (ok: boolean, detail: string) => { if (!ok) failures.push(detail); };
    lines.push(`observer id=${ids[10] ?? "<missing>"}; sampled at actual wall offsets in ms`);
    lines.push(...samples.map(s => `${s.target}\t${s.at.toFixed(1)}\t${s.connection}\t${s.nearby}\t${s.visibility}`));
    check(samples.length === 12 && samples.every(s =>
      s.connection === "已连接" && s.nearby === "附近 10 人" && s.visibility === "visible"), "L6 observer samples");
    check(samples.every(s => Math.round(s.at / 5000) * 5000 === s.target), "observer missed a five-second sample");
    if (start) lines.push(`collection_elapsed_ms=${Date.now() - start}, measurement_window_ms=${duration}`);
    lines.push("bot handle account_id Step rawStatus60 pairedStatus60 pairedPct Correction Roster Gone pairedTotal missingAfterDrain correctionReplies unexpectedStatus mismatchStatus p50_ms p95_ms max_ms close_code");
    const detail: string[] = [];
    for (const [i, bot] of bots.entries()) {
      try {
        const s = await bot.page.evaluate(() => window.m2Bot.read());
        const wantedMask = ((1 << ids.length) - 1) ^ (1 << i);
        const tail = s.rosters.filter(r => r.at >= duration - 5000);
        const acknowledgements = s.steps.filter(step => step.reply === "status");
        const pairedInWindow = acknowledgements.filter(step => step.inWindow).length;
        const rtts = acknowledgements.map(step => step.rtt!).sort((a, b) => a - b);
        const missing = s.steps.filter(step => step.reply === "pending" || step.reply === "missing").length;
        const corrected = s.steps.filter(step => step.reply === "correction").length;
        const p95 = quantile(rtts, 0.95), max = quantile(rtts, 1);
        const label = "B" + (i + 1);
        lines.push([label, bot.handle, bot.id, s.steps.length, s.status, pairedInWindow,
          (100 * pairedInWindow / (s.steps.length || 1)).toFixed(2), s.correction, s.rosters.length, s.gone,
          rtts.length, missing, corrected, s.unexpectedStatus, s.mismatchStatus, quantile(rtts, 0.5).toFixed(2),
          p95.toFixed(2), max.toFixed(2), s.closeCode ?? "open"].join("\t"));
        if (s.steps.length !== duration / period || !s.steps.every((step, n) => step.slot === n)) {
          workloadFailures.push(label + " incomplete 600-slot 10 Hz workload");
        }
        check(s.correction === 0, label + " L1 corrections");
        check(s.steps.length > 0 && pairedInWindow >= s.steps.length * 0.95, label + " L2 matching Status within 60s <95%");
        check(p95 <= 250 && max <= 1000, label + " L3 observed p95/max latency");
        check(s.rosters.length >= 540 && tail.length > 0 && tail.every(r => r.count === 10 && r.mask === wantedMask), label + " L4 roster");
        check(s.open && s.closeCode === null && s.gone === 0 && s.errors.length === 0, label + " L5 socket/gone/error");
        detail.push(`${label} visibility=${s.visibility.join(",")} errors=${s.errors.join(",")} unexpectedStatus=${s.unexpectedStatus}`,
          "steps: slot/planned_ms/sent_ms/x/matched_rtt_ms",
          s.steps.map(t => [t.slot, t.slot * period, t.sent.toFixed(1), t.x, t.reply === "status" ? t.rtt!.toFixed(2) : t.reply].join("/")).join(" "),
          `roster: received_ms/count/identity_mask_hex; expected=${wantedMask.toString(16)}; bits 0..9=B1..B10, bit 10=observer`,
          s.rosters.map(r => [r.at.toFixed(1), r.count, r.mask.toString(16)].join("/")).join(" "));
      } catch { failures.push(`B${i + 1} measurement unavailable`); }
    }
    check(bots.length === 10, "ten browser contexts required");
    if (observer) {
      try {
        const changes = await observer.evaluate(() => window.m2ObserverVisibility ?? []);
        lines.push("observer visibility: " + changes.map(v => Math.round(v.at - start) + ":" + v.state).join(" "));
        if (start) check(changes.length > 0 && changes.every(v => v.at >= start + duration || v.state === "visible"),
          "observer was not continuously visible");
      } catch { failures.push("observer visibility unavailable"); }
      try { await observer.screenshot({ path: path("r1-load-observer.png"), timeout: 10_000 }); }
      catch { failures.push("observer screenshot unavailable"); }
    }
    lines.push("workload: " + (workloadFailures.length ? workloadFailures.join(" | ") : "600 scheduled slots per bot"),
      "checks: " + (failures.length ? failures.join(" | ") : "L1–L6 PASS"), ...detail);
    try { writeFileSync(statsFile, lines.join("\n") + "\n", "utf8"); }
    finally { await Promise.allSettled(contexts.map(context => context.close())); }
  }
  expect([...failures, ...workloadFailures], "see r1-load-stats.txt for per-player measurements").toEqual([]);
});
