import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance as nodePerformance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { ActorSchema, InboxSchema, ServerFrameSchema, type Facing, type Tile } from "../src/infrastructure/contract";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";
import { visibleTiles } from "../src/shared/map/vision";
import type { LiveWorld } from "../src/shared/stores/liveWorldStore";
import { latencySummary, pairWalkStatuses, replyBySeq, type WorldWire as Wire } from "./m45-qa-world-acks";
import { installWalkPageProbe } from "./m45-qa-world-trace";

const parsed = parseTerrainGrid(readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));
if (parsed.kind !== "ok") throw new Error(parsed.reason);
const grid = parsed.grid;
const key = (tile: Tile) => tile.x + "," + tile.y;
const walkable = (tile: Tile) => {
  const terrain = terrainAt(grid, tile);
  return terrain !== null && walkableTerrain[terrain];
};
const directions = [
  { key: "w", facing: "N", dx: 0, dy: -1 },
  { key: "a", facing: "W", dx: -1, dy: 0 },
  { key: "s", facing: "S", dx: 0, dy: 1 },
  { key: "d", facing: "E", dx: 1, dy: 0 },
] as const;
type Direction = typeof directions[number];
const tileAfter = (tile: Tile, direction: Direction, distance = 1) => ({
  x: tile.x + direction.dx * distance, y: tile.y + direction.dy * distance,
});
const headers = { "X-AHC-CSRF": "1" };
const pathFor = (info: TestInfo, file: string) => process.env.AHC_E2E_EVIDENCE_DIR
  ? join(process.env.AHC_E2E_EVIDENCE_DIR, file) : info.outputPath(file);
function save(info: TestInfo, file: string, evidence: unknown) {
  writeFileSync(pathFor(info, file), JSON.stringify(evidence, null, 2));
}

function saveLines(info: TestInfo, file: string, evidence: object[]) {
  writeFileSync(pathFor(info, file), evidence.map(value => JSON.stringify(value)).join("\n") + "\n");
}

async function createPlayer(browser: Browser, baseURL: string | undefined, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor: 1 });
  const handle = "qa055_" + randomBytes(5).toString("hex");
  const reg = await context.request.post("/api/v1/identity/register", {
    headers, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(reg.status()).toBe(200);
  return { context, page: await context.newPage(), account: ActorSchema.parse(await reg.json()).account.id, handle };
}

async function openWorld(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 15_000 });
  await expect(page.getByTestId("world-canvas")).toBeVisible({ timeout: 15_000 });
}

async function teleport(page: Page, to: Tile) {
  const reply = await page.context().request.post("/api/v1/world/teleport", { headers, data: { target: to } });
  expect(reply.status()).toBe(200);
  expect((await reply.json()).avatar.tile).toEqual(to);
  await openWorld(page);
  await expect(page.getByTestId("minimap-coords")).toHaveText("(" + to.x + ", " + to.y + ")");
}

type SentWalk = Extract<Wire, { type: "sent" }>;
async function observeWire(page: Page, focus = false) {
  const channel = await page.context().newCDPSession(page);
  const sockets = new Set<string>();
  const wire: Wire[] = [];
  const walks: SentWalk[] = [];
  const transport: { atMs: number; socket: string; kind: string; opcode?: number; detail?: string; wallTimeMs?: number }[] = [];
  const browserTrace: object[] = [];
  const handshakes = new Map<string, { offsetMs: number; connKey?: string; acceptHash?: string; statusSeq: number; walkSeq: number }>();
  const rosters = new Map<string, { count: number; lastAtMs: number }>();
  const listeners = new Set<() => void>();
  function hashHeader(headers: Record<string, unknown>, name: string) {
    const raw = Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
    return typeof raw === "string" && raw.trim() ? createHash("sha256").update(raw.trim()).digest("hex") : undefined;
  }
  function record(event: string, socket: string, monoMs: number, fields: object = {}) {
    if (!focus) return;
    const handshake = handshakes.get(socket);
    if (!handshake) return;
    browserTrace.push({ source: "chromium", event, socket, connKey: handshake.connKey, acceptHash: handshake.acceptHash,
      wallMs: handshake.offsetMs + monoMs, monoMs, ...fields });
  }
  channel.on("Network.webSocketCreated", event => {
    if (new URL(event.url).pathname === "/ws") sockets.add(event.requestId);
  });
  channel.on("Network.webSocketFrameSent", event => {
    if (!sockets.has(event.requestId) || event.response.opcode !== 1) return;
    const payload = JSON.parse(event.response.payloadData);
    if (payload.kind === "Walk") {
      const entry = { atMs: event.timestamp * 1000, socket: event.requestId, type: "sent" as const, payload };
      walks.push(entry);
      wire.push(entry);
      const trace = handshakes.get(entry.socket);
      if (trace) record("walk-send", entry.socket, entry.atMs, { dir: payload.dir, walkSeq: ++trace.walkSeq });
      for (const check of listeners) check();
    }
  });
  channel.on("Network.webSocketFrameReceived", event => {
    if (!sockets.has(event.requestId)) return;
    const base = { atMs: event.timestamp * 1000, socket: event.requestId };
    if (event.response.opcode !== 1) {
      transport.push({ ...base, kind: "control", opcode: event.response.opcode, detail: event.response.payloadData });
      return;
    }
    const received = JSON.parse(event.response.payloadData);
    if (received.kind === "Roster") {
      const previous = rosters.get(base.socket);
      rosters.set(base.socket, { count: (previous?.count ?? 0) + 1, lastAtMs: base.atMs });
    } else {
      transport.push({ ...base, kind: received.kind, opcode: event.response.opcode });
      const payload = ServerFrameSchema.parse(received);
      wire.push({ ...base, type: "received", payload });
      const trace = handshakes.get(base.socket);
      if (trace && payload.kind === "Status") {
        const { accountId, tile, facing } = payload.self.avatar;
        record("status-recv", base.socket, base.atMs, { accountId, tile, facing, statusSeq: ++trace.statusSeq });
      } else if (trace && payload.kind === "Welcome") {
        record("welcome-recv", base.socket, base.atMs, { role: payload.role });
      } else if (trace && payload.kind === "Correction") {
        record("correction-recv", base.socket, base.atMs, { tile: payload.tile });
      }
    }
  });
  channel.on("Network.webSocketWillSendHandshakeRequest", event => {
    if (!sockets.has(event.requestId)) return;
    const monoMs = event.timestamp * 1000;
    const wallMs = event.wallTime * 1000;
    transport.push({ atMs: monoMs, socket: event.requestId, kind: "handshake", wallTimeMs: wallMs });
    if (!focus) return;
    handshakes.set(event.requestId, { offsetMs: wallMs - monoMs,
      connKey: hashHeader(event.request.headers, "sec-websocket-key"), statusSeq: 0, walkSeq: 0 });
    record("handshake-send", event.requestId, monoMs);
  });
  channel.on("Network.webSocketHandshakeResponseReceived", event => {
    const handshake = handshakes.get(event.requestId);
    if (!handshake) return;
    handshake.acceptHash = hashHeader(event.response.headers, "sec-websocket-accept");
    record("ws-open", event.requestId, event.timestamp * 1000, { status: event.response.status });
  });
  channel.on("Network.webSocketClosed", event => {
    if (!sockets.has(event.requestId)) return;
    const base = { atMs: event.timestamp * 1000, socket: event.requestId };
    wire.push({ ...base, type: "closed" });
    transport.push({ ...base, kind: "closed" });
    record("close", base.socket, base.atMs);
  });
  channel.on("Network.webSocketFrameError", event => {
    if (sockets.has(event.requestId)) transport.push({ atMs: event.timestamp * 1000, socket: event.requestId,
      kind: "error", detail: event.errorMessage });
  });
  await channel.send("Network.enable");
  if (focus) await channel.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  function waitForWalks(count: number, timeout: number) {
    if (walks.length >= count || timeout <= 0) return Promise.resolve();
    return new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        listeners.delete(check);
        resolve();
      };
      const check = () => { if (walks.length >= count) finish(); };
      const timer = setTimeout(finish, timeout);
      listeners.add(check);
    });
  }
  function sendKey(type: "keyDown" | "keyUp", direction: Direction) {
    const letter = direction.key.toUpperCase();
    return channel.send("Input.dispatchKeyEvent", { type, key: direction.key, code: "Key" + letter,
      windowsVirtualKeyCode: letter.charCodeAt(0), nativeVirtualKeyCode: letter.charCodeAt(0) });
  }
  return { wire, walks, transport, browserTrace, rosters, waitForWalks, sendKey };
}

function walkRegions() {
  const centers: Tile[] = [];
  for (let y = 5; y < grid.height - 5; y++) {
    for (let x = 5; x < grid.width - 5; x++) {
      if ([...centers, grid.spawn].some(tile => Math.abs(tile.x - x) < 11 && Math.abs(tile.y - y) < 11)) continue;
      let open = true;
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) open &&= walkable({ x: x + dx, y: y + dy });
      }
      if (open) centers.push({ x, y });
      if (centers.length === 10) return centers;
    }
  }
  throw new Error("The candidate map lacks ten independent walkable regions.");
}

function rng(seed: number) {
  return (max: number) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * max);
  };
}

declare global {
  interface Window {
    qaProjection: Projection | null;
    qaWheels: WheelEventTrace[];
  }
}
async function moveRandomly(walk: Awaited<ReturnType<typeof observeWire>>, page: Page, center: Tile, seed: number, startOffset: number) {
  const choose = rng(seed);
  const inside = (tile: Tile) => Math.abs(center.x - tile.x) <= 4 && Math.abs(center.y - tile.y) <= 4;
  const safeSegment = (from: Tile, direction: Direction, steps: number) =>
    Array.from({ length: steps + 1 }, (_, offset) => tileAfter(from, direction, offset + 1)).every(walkable);
  let predicted = center;
  let previous: Direction | undefined;
  const segments: { facing: Facing; intendedSteps: number; sentSteps: number; pressAtMs: number; releaseAtMs: number }[] = [];
  const errors: string[] = [];
  const recoveries = [];
  await sleep(startOffset);
  let firstKeyRecorded = false;
  let deadline = nodePerformance.now() + 5_000;
  let lastDeadline = deadline;
  for (;;) {
    if (nodePerformance.now() >= deadline) {
      if (!firstKeyRecorded) throw new Error("The first trusted WASD keydown did not reach the page.");
      const held = await page.evaluate(() => {
        const { firstTrustedKeyDown, lastTrustedKeyUp } = window.qaWorldPage;
        return firstTrustedKeyDown === null || lastTrustedKeyUp === null ? 0 : lastTrustedKeyUp - firstTrustedKeyDown;
      });
      if (held >= 60_000) break;
      if (nodePerformance.now() >= lastDeadline) break;
      // Include a further genuine hold segment when CDP's final keyup arrived before 60 native seconds.
      deadline = Math.min(lastDeadline, nodePerformance.now() + Math.max(250, 60_150 - held));
    }
    let options = directions.flatMap(direction => [2, 3, 4].filter(steps =>
      direction !== previous && inside(tileAfter(predicted, direction, steps + 1)) && safeSegment(predicted, direction, steps))
      .map(steps => ({ direction, steps })));
    if (!options.length) {
      recoveries.push({ plannedFrom: predicted, nextWalkIndex: walk.walks.length });
      options = directions.flatMap(direction => [1, 2, 3].filter(steps =>
        safeSegment(predicted, direction, steps))
        .map(steps => ({ direction, steps })));
    }
    const option = options[choose(options.length)];
    if (!option) {
      errors.push("No legal randomized hold segment from " + key(predicted));
      await sleep(250);
      continue;
    }
    const { direction, steps } = option;
    previous = direction;
    const before = walk.walks.length;
    const pressAtMs = nodePerformance.now();
    const pressed = walk.sendKey("keyDown", direction);
    let releaseAtMs: number;
    try {
      if (!firstKeyRecorded) {
        await pressed;
        if (await page.evaluate(() => window.qaWorldPage.firstTrustedKeyDown) === null) {
          throw new Error("The first trusted WASD keydown did not reach the page.");
        }
        firstKeyRecorded = true;
        deadline = nodePerformance.now() + 60_150;
        lastDeadline = deadline + 3_000;
      }
      const timeout = Math.min(deadline - nodePerformance.now(), (steps + 2) * 350);
      await walk.waitForWalks(before + steps, timeout);
    } finally {
      releaseAtMs = nodePerformance.now();
      await Promise.all([pressed, walk.sendKey("keyUp", direction)]);
    }
    for (const event of walk.walks.slice(before)) {
      const outgoing = directions.find(item => item.facing === event.payload.dir);
      if (!outgoing) continue;
      const target = tileAfter(predicted, outgoing);
      if (walkable(target)) predicted = target;
    }
    const sentSteps = walk.walks.length - before;
    segments.push({ facing: direction.facing, intendedSteps: steps, sentSteps, pressAtMs, releaseAtMs });
    if (sentSteps < steps && nodePerformance.now() + 30 < deadline) errors.push("Held input sent " + sentSteps + " of " + steps + " steps.");
  }
  await sleep(600);
  return { segments, errors, recoveries };
}

function summarizeWalk(wire: Wire[], center: Tile) {
  let intended = center;
  const attributedCorrections = new Set<number>();
  const samples = pairWalkStatuses(wire).map(pair => {
    const entry = wire[pair.sendIndex];
    if (entry?.type !== "sent") throw new Error("Missing outbound Walk.");
    const direction = directions.find(item => item.facing === entry.payload.dir);
    if (!direction) throw new Error("Unknown Walk direction.");
    const from = intended;
    const target = tileAfter(from, direction);
    const legal = walkable(target);
    const originalMs = pair.ms;
    const originalAckMs = pair.ackMs;
    if (legal) {
      intended = target;
      return { ...pair, from, target, legal, originalMs, originalAckMs, correctionIndex: null, rejectionMs: null };
    }

    // The oracle advances on traversable input and leaves blocked terrain at the model's previous tile.
    // A rejected input is verified only by a unique matching Correction before the next input.
    // 066: with seq the Correction names the rejected Walk, even when it was queued and arrives after the next input.
    const bySeq = replyBySeq(wire, pair.sendIndex, "Correction");
    const matching = [];
    if (bySeq !== undefined) matching.push(bySeq);
    else if (entry.payload.seq === undefined) for (let index = pair.sendIndex + 1; index < wire.length; index++) {
      const reply = wire[index]!;
      if (reply.socket !== entry.socket) continue;
      if (reply.type === "sent" || reply.type === "closed") break;
      if (reply.payload.kind === "Correction" && key(reply.payload.tile) === key(from)) matching.push(index);
    }
    const correctionIndex = matching.length === 1 ? matching[0]! : null;
    if (correctionIndex !== null) attributedCorrections.add(correctionIndex);
    return { ...pair, from, target, legal, originalMs, originalAckMs, ms: null, ackMs: null,
      correctionIndex, rejectionMs: correctionIndex === null ? null : wire[correctionIndex]!.atMs - entry.atMs };
  });
  const corrections = wire.flatMap((entry, index) => entry.type === "received" && entry.payload.kind === "Correction" ? [index] : []);
  const lastStatus = [...wire].reverse().find(entry => entry.type === "received" && entry.payload.kind === "Status");
  const final = lastStatus?.type === "received" && lastStatus.payload.kind === "Status" ? lastStatus.payload.self.avatar.tile : null;
  return { samples, corrections, unexplainedCorrections: corrections.filter(index => !attributedCorrections.has(index)), intended, final };
}

test("055 A6 · 10 independent human Pilots hold randomized WASD for 60 seconds", async ({ browser, baseURL }, info) => {
  test.setTimeout(155_000);
  const viewport = { width: 500, height: 300 };
  const players: Awaited<ReturnType<typeof createPlayer>>[] = [];
  const start = new Date().toISOString();
  try {
    const crew = [];
    for (const [index, center] of walkRegions().entries()) {
      const player = await createPlayer(browser, baseURL, viewport);
      players.push(player);
      await installWalkPageProbe(player.context);
      const wire = await observeWire(player.page, true);
      await openWorld(player.page);
      await teleport(player.page, center);
      crew.push({ player, wire, center, seed: (550600 + index * 0x9e3779b1) >>> 0 });
    }
    const cursors = crew.map(({ wire }) => wire.wire.length);
    const running = await Promise.allSettled(crew.map(({ player, wire, center, seed }, index) =>
      moveRandomly(wire, player.page, center, seed, 73 * index)));
    const results = await Promise.all(crew.map(async ({ player, wire, center, seed }, index) => {
      const client = await player.page.evaluate(() => {
        const { keys, sockets, statuses, role, tile, firstTrustedKeyDown, lastTrustedKeyUp } = window.qaWorldPage;
        return { keys, sockets, statuses, firstTrustedKeyDown, lastTrustedKeyUp, sample: { at: Date.now(), authoritative: tile,
          connection: { kind: sockets.at(-1)?.type === "open" ? "live" : "lost", role },
          hud: document.querySelector('[data-testid="minimap-coords"]')?.textContent ?? null,
          connectionText: document.querySelector('[data-testid="connection-state"]')?.textContent ?? null } };
      });
      const frames = wire.wire.slice(cursors[index]);
      const movement = summarizeWalk(frames, center);
      const result = running[index]!;
      const control = result.status === "fulfilled" ? result.value : { segments: [], errors: [String(result.reason)], recoveries: [] };
      const { keys, sample: finalClientSnapshot, sockets, statuses, firstTrustedKeyDown, lastTrustedKeyUp } = client;
      const heldRunMs = firstTrustedKeyDown === null || lastTrustedKeyUp === null ? 0 : lastTrustedKeyUp - firstTrustedKeyDown;
      const maxKeyGapMs = Math.max(0, ...keys.flatMap((event, i) => event.type === "keydown" && i > 0 ? [event.at - keys[i - 1]!.at] : []));
      const transport = [...wire.transport];
      const firstWalk = frames.find(frame => frame.type === "sent");
      const lastWalk = [...frames].reverse().find(frame => frame.type === "sent");
      const lastNonRoster = [...transport].reverse().find(frame => frame.socket === lastWalk?.socket && frame.opcode !== undefined);
      const roster = lastWalk ? wire.rosters.get(lastWalk.socket) : undefined;
      const lastIncoming = roster && roster.lastAtMs > (lastNonRoster?.atMs ?? 0)
        ? { kind: "Roster", atMs: roster.lastAtMs, socket: lastWalk!.socket, opcode: 1 } : lastNonRoster;
      return { account: player.account, handle: player.handle, center, seed, frames, transport, ...movement, ...control, keys,
        finalClientSnapshot, sockets, maxKeyGapMs, heldRunMs, firstTrustedKeyDown, lastTrustedKeyUp, firstWalk, lastWalk, lastIncoming, roster,
        chromiumTrace: wire.browserTrace, pageTrace: statuses };
    }));
    const samples = results.flatMap(result => result.samples);
    const statusAttempts = samples.filter(sample => sample.legal);
    const confirmedStatus = statusAttempts.flatMap(sample => sample.ackMs === null ? [] : [sample.ackMs]);
    const confirmedRejections = samples.flatMap(sample => sample.rejectionMs === null ? [] : [sample.rejectionMs]);
    const summary = {
      client: "Playwright headless Chromium " + browser.version(), start, viewport,
      timings: latencySummary(statusAttempts.flatMap(sample => sample.ms === null ? [] : [sample.ms])),
      acknowledgementTimings: latencySummary(confirmedStatus),
      rejectionTimings: latencySummary(confirmedRejections),
      allConfirmationTimings: latencySummary([...confirmedStatus, ...confirmedRejections]),
      originalTimings: latencySummary(samples.flatMap(sample => sample.originalMs === null ? [] : [sample.originalMs])),
      originalAcknowledgementTimings: latencySummary(samples.flatMap(sample => sample.originalAckMs === null ? [] : [sample.originalAckMs])),
      walkCount: samples.length,
      movementAttempts: statusAttempts.length,
      confirmedMovements: confirmedStatus.length,
      confirmedTerrainRejections: confirmedRejections.length,
      unconfirmedTerrainRejections: samples.filter(sample => !sample.legal && sample.correctionIndex === null).length,
      missingReplies: samples.length - confirmedStatus.length - confirmedRejections.length,
      originalMissingReplies: samples.filter(sample => sample.originalMs === null).length,
      corrections: results.reduce((count, player) => count + player.corrections.length, 0),
      unexplainedCorrections: results.reduce((count, player) => count + player.unexplainedCorrections.length, 0),
      illegalTargets: samples.filter(sample => !sample.legal).length,
      players: results.map(({ frames, transport, recoveries, samples: movement, keys, segments, corrections, chromiumTrace, pageTrace, ...player }) => ({
        ...player, frames: frames.length, sent: movement.length, keyEvents: keys.length, pageStatusFrames: pageTrace.length,
        heldSegments: segments.length, corrections: corrections.length, recoveries: recoveries.length,
        focusLost: keys.filter(event => !event.focused || event.visibility !== "visible").length,
      })),
    };
    saveLines(info, "a6-chromium-trace.jsonl", results.flatMap(player =>
      player.chromiumTrace.map(event => ({ accountId: player.account, ...event }))));
    saveLines(info, "a6-page-trace.jsonl", results.flatMap(player => player.pageTrace));
    save(info, "a6-wasd-frames.json", { summary, results: results.map(({ chromiumTrace, pageTrace, ...player }) => player) });
    expect.soft(summary.players).toHaveLength(10);
    expect.soft(summary.missingReplies).toBe(0);
    expect.soft(summary.unconfirmedTerrainRejections).toBe(0);
    expect.soft(summary.unexplainedCorrections).toBe(0);
    expect.soft(summary.timings.p95).not.toBeNull();
    expect.soft(summary.timings.p95 ?? Infinity).toBeLessThanOrEqual(150);
    expect.soft(summary.acknowledgementTimings.p95 ?? Infinity).toBeLessThanOrEqual(150);
    for (const player of results) {
      expect.soft(player.errors, player.handle).toEqual([]);
      expect.soft(player.heldRunMs, player.handle).toBeGreaterThanOrEqual(60_000);
      expect.soft(player.keys.every(event => event.trusted && event.focused && event.visibility === "visible"), player.handle).toBe(true);
      expect.soft(new Set(player.segments.map(segment => segment.facing)).size, player.handle).toBe(4);
      expect.soft(player.finalClientSnapshot.connection, player.handle).toEqual({ kind: "live", role: "Pilot" });
      expect.soft(player.finalClientSnapshot.authoritative, player.handle).toEqual(player.final);
      expect.soft(player.final, player.handle).toEqual(player.intended);
    }
  } finally {
    await Promise.all(players.map(player => player.context.close()));
  }
});

function reachableSteps(from: Tile, target: Tile, seen: ReadonlySet<string>) {
  const checked = new Set([key(from)]);
  const queue = [{ tile: from, steps: 0 }];
  for (const { tile, steps } of queue) {
    if (key(tile) === key(target)) return steps;
    for (const direction of directions) {
      const next = tileAfter(tile, direction);
      const id = key(next);
      if (!seen.has(id) || checked.has(id) || !walkable(next)) continue;
      checked.add(id);
      queue.push({ tile: next, steps: steps + 1 });
    }
  }
  return null;
}

async function pointFor(page: Page, from: Tile, target: Tile) {
  const box = await page.getByTestId("world-canvas").boundingBox();
  if (!box) throw new Error("Missing world canvas.");
  const scale = Math.min(box.width / 25, box.height / 15);
  return { x: box.x + box.width / 2 + (target.x - from.x) * scale,
    y: box.y + box.height / 2 + (target.y - from.y) * scale };
}

async function motionProbe(page: Page) {
  return page.evaluateHandle(async () => {
    const resource = performance.getEntriesByType("resource")
      .find(entry => new URL(entry.name).pathname === "/src/shared/stores/liveWorldStore.ts");
    if (!resource) throw new Error("Live world module was not loaded.");
    const { getLiveWorldSnap } = await import(resource.name) as { getLiveWorldSnap(): LiveWorld };
    return {
      tile() { return getLiveWorldSnap().self?.avatar.tile ?? null; },
      resting(target: Tile) {
        const { self, localPos } = getLiveWorldSnap();
        return self?.avatar.tile.x === target.x && self.avatar.tile.y === target.y && !self.route &&
          localPos?.x === target.x + 0.5 && localPos.y === target.y + 0.5;
      },
      arm() {
        type Probe = { clickAt?: number; observedAt?: number; trusted?: boolean; point?: Tile;
          initial?: Tile | null; first?: { at: number; pos: Tile }; timeOrigin: number;
          render: { at: number; pos: Tile | null; routeRemaining: number | null }[] };
        const trace: Probe = { render: [], timeOrigin: performance.timeOrigin };
        const result = new Promise<Probe>(resolve => {
          const fallback = setTimeout(() => resolve(trace), 1300);
          const clicked = (event: MouseEvent) => {
            clearTimeout(fallback);
            trace.clickAt = event.timeStamp;
            trace.observedAt = performance.now();
            trace.trusted = event.isTrusted;
            trace.point = { x: event.clientX, y: event.clientY };
            trace.initial = getLiveWorldSnap().localPos;
            function sample() {
              const at = performance.now();
              const { localPos: pos, self } = getLiveWorldSnap();
              trace.render.push({ at, pos, routeRemaining: self?.route?.remaining ?? null });
              if (pos && trace.initial && Math.hypot(pos.x - trace.initial.x, pos.y - trace.initial.y) > 0.01) {
                trace.first = { at, pos };
                resolve(trace);
              } else if (at - trace.clickAt! > 1100) resolve(trace);
              else requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
          };
          const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="world-canvas"]')!;
          canvas.addEventListener("click", clicked, { once: true, capture: true });
          setTimeout(() => canvas.removeEventListener("click", clicked, true), 1300);
        });
        return result;
      },
    };
  });
}

test("055 A7 · all 20 reachable visible clicks begin movement within 200 ms", async ({ browser, baseURL }, info) => {
  test.setTimeout(150_000);
  const viewport = { width: 1366, height: 768 };
  const player = await createPlayer(browser, baseURL, viewport);
  const center = { x: 60, y: 28 };
  try {
    const { page } = player;
    const ws = await observeWire(page);
    await openWorld(page);
    await teleport(page, center);
    const rawRules = await player.context.request.get("/api/v1/world/info");
    expect(rawRules.ok()).toBe(true);
    const { rules } = await rawRules.json();
    const probe = await motionProbe(page);
    const endpoints = [[8, 4], [7, 1], [5, -4], [3, 5], [1, -5], [0, 3], [-3, -2], [-3, 3], [-2, 0], [4, 0]];
    const route = endpoints.flatMap(([dx, dy]) => [{ x: center.x + dx!, y: center.y + dy! }, center]);
    const samples = [];
    for (const [index, planned] of route.entries()) {
      const from = await probe.evaluate(handle => handle.tile());
      if (!from) throw new Error("Authoritative current tile is unavailable.");
      const seen = visibleTiles(grid, from, rules.visionRadius);
      const reachable = (target: Tile) => {
        const steps = reachableSteps(from, target, seen);
        return steps !== null && steps > 0 && steps <= rules.moveMaxSteps;
      };
      const target = reachable(planned) ? planned : route.find(reachable);
      if (!target) throw new Error("No eligible click target from " + key(from));
      const point = await pointFor(page, from, target);
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("data-testid"), point);
      const wireStart = ws.wire.length;
      const response = page.waitForResponse(r => r.url().endsWith("/world/move-to"), { timeout: 1800 }).catch(() => null);
      const pending = await probe.evaluateHandle(handle => ({ result: handle.arm() }));
      await page.mouse.click(point.x, point.y);
      const [trace, reply] = await Promise.all([pending.evaluate(item => item.result), response]);
      await pending.dispose();
      const deadline = nodePerformance.now() + 5500;
      let arrived = await probe.evaluate((handle, to) => handle.resting(to), target);
      while (reply?.ok() && !arrived && nodePerformance.now() < deadline) {
        await sleep(40);
        arrived = await probe.evaluate((handle, to) => handle.resting(to), target);
      }
      const latency = trace.clickAt === undefined || !trace.first ? null : trace.first.at - trace.clickAt;
      const timing = await page.evaluate(() => {
        const entry = performance.getEntriesByType("resource")
          .filter((item): item is PerformanceResourceTiming =>
            item instanceof PerformanceResourceTiming && new URL(item.name).pathname === "/api/v1/world/move-to").at(-1);
        return entry ? { start: entry.startTime, requestStart: entry.requestStart,
          responseStart: entry.responseStart, responseEnd: entry.responseEnd } : null;
      });
      samples.push({ attempt: index + 1, planned, from, target, mapShortestSteps: reachableSteps(from, target, seen),
        point, hit, trace, latency, timing, request: reply?.request().postDataJSON() ?? null, status: reply?.status() ?? null,
        body: reply ? await reply.json().catch(() => null) : null, arrived, frames: ws.wire.slice(wireStart) });
    }
    await probe.dispose();
    const summary = { Chromium: browser.version(), viewport, account: player.account, handle: player.handle, rules,
      count: samples.length, arrived: samples.filter(sample => sample.arrived).length,
      timings: latencySummary(samples.flatMap(sample => sample.latency === null ? [] : [sample.latency])) };
    save(info, "a7-click-routes.json", { summary, samples });
    expect.soft(samples).toHaveLength(20);
    for (const sample of samples) {
      const label = "attempt " + sample.attempt;
      expect.soft(sample.hit, label).toBe("world-canvas");
      expect.soft(sample.trace.trusted, label).toBe(true);
      expect.soft(sample.mapShortestSteps, label).toBeGreaterThan(0);
      expect.soft(sample.request?.target, label).toEqual(sample.target);
      expect.soft(sample.status, label).toBe(200);
      expect.soft(sample.latency ?? Infinity, label).toBeLessThanOrEqual(200);
      expect.soft(sample.arrived, label).toBe(true);
    }
  } finally {
    await player.context.close();
  }
});

type Projection = { source: number[]; draw: number[]; mapAt: number[] | null };
type WheelEventTrace = { at: number; dy: number; trusted: boolean; testIds: string[]; labels: string[] };
const rasterTilePixels = 16;
async function observeCanvas(context: BrowserContext) {
  await context.addInitScript(({ mapWidth, mapHeight }) => {
    const target = window;
    target.qaProjection = null;
    target.qaWheels = [];
    const terrainDraw = new WeakMap<HTMLCanvasElement, number[]>();
    const original = CanvasRenderingContext2D.prototype.drawImage as (source: CanvasImageSource, ...parameters: number[]) => void;
    CanvasRenderingContext2D.prototype.drawImage = function (source: CanvasImageSource, ...parameters: number[]) {
      original.call(this, source, ...parameters);
      if (!(source instanceof HTMLCanvasElement)) return;
      if (parameters.length === 2 && source.width === mapWidth && source.height === mapHeight) {
        terrainDraw.set(this.canvas, parameters);
      } else if (parameters.length === 8 && this.canvas.dataset.testid === "world-canvas") {
        target.qaProjection = { source: [source.width, source.height], draw: parameters, mapAt: terrainDraw.get(source) ?? null };
      }
    };
    addEventListener("wheel", (event) => {
      const path = event.composedPath().filter((el): el is HTMLElement => el instanceof HTMLElement);
      target.qaWheels.push({ at: performance.timeOrigin + event.timeStamp, dy: event.deltaY, trusted: event.isTrusted,
        testIds: path.flatMap(el => el.dataset.testid ? [el.dataset.testid] : []),
        labels: path.flatMap(el => el.getAttribute("aria-label") ? [el.getAttribute("aria-label")!] : []) });
    }, { capture: true, passive: true });
  }, { mapWidth: grid.width * rasterTilePixels, mapHeight: grid.height * rasterTilePixels });
}

async function layout(page: Page) {
  await expect.poll(() => page.evaluate(() => window.qaProjection?.mapAt ?? null)).not.toBeNull();
  return page.evaluate(({ rasterTilePixels }) => {
    const app = window;
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="world-canvas"]')!;
    const dock = document.querySelector('[data-testid="chat-dock"]')!;
    const projection = app.qaProjection!;
    const rect = canvas.getBoundingClientRect().toJSON();
    const tilesX = canvas.width / (projection.draw[6]! / projection.draw[2]! * rasterTilePixels);
    const tilesY = canvas.height / (projection.draw[7]! / projection.draw[3]! * rasterTilePixels);
    return { browser: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      root: { clientWidth: document.documentElement.clientWidth, clientHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
      body: { scrollWidth: document.body.scrollWidth, scrollHeight: document.body.scrollHeight },
      scrollX, scrollY, canvasRect: rect, canvasRaster: [canvas.width, canvas.height],
      dockRect: dock.getBoundingClientRect().toJSON(), dockExpanded: dock.getAttribute("data-expanded"),
      tileCssPx: [rect.width / tilesX, rect.height / tilesY], visibleTileSpan: [tilesX, tilesY], projection,
      coords: document.querySelector('[data-testid="minimap-coords"]')?.textContent };
  }, { rasterTilePixels });
}

async function wheelOverlay(page: Page, name: string, surface: Locator, dy = 180) {
  const before = await layout(page);
  const wheelCursor = await page.evaluate(() => window.qaWheels.length);
  const scrollData = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return { x: element.scrollLeft, y: element.scrollTop, width: element.scrollWidth, height: element.scrollHeight,
      clientWidth: element.clientWidth, clientHeight: element.clientHeight,
      ownHit: element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)) };
  };
  const overlayBefore = await surface.evaluate(scrollData, undefined, { timeout: 4000 });
  await surface.hover({ timeout: 4000 });
  await page.mouse.wheel(0, dy);
  await expect.poll(() => page.evaluate(() => window.qaWheels.length)).toBeGreaterThan(wheelCursor);
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const overlayAfter = await surface.evaluate(scrollData);
  const events = await page.evaluate(cursor => window.qaWheels.slice(cursor), wheelCursor);
  const after = await layout(page);
  return { name, before, after, overlayBefore, overlayAfter, events };
}

async function configureChat(world: Awaited<ReturnType<typeof createPlayer>>, peer: Awaited<ReturnType<typeof createPlayer>>) {
  const request = await world.context.request.post("/api/v1/social/friend/acquaint", { headers,
    data: { to: peer.account, key: randomUUID() } });
  expect(request.status(), await request.text()).toBe(200);
  const accepted = await peer.context.request.post("/api/v1/social/friend/respond", { headers,
    data: { from: world.account, subject: { kind: "Acquaint" }, accept: true } });
  expect(accepted.status(), await accepted.text()).toBe(200);
  const response = await peer.context.request.get("/api/v1/chat/inbox");
  expect(response.ok()).toBe(true);
  const [conversation] = InboxSchema.parse(await response.json());
  expect(conversation).toBeDefined();
  // Fill the genuine chat history so the wheel can actually scroll at both viewport heights.
  const text = "世界验收：这是用于检查聊天记录滚轮的真实消息。欢迎来到大礼堂，聊天滚动时世界画布应保持原位。";
  for (let i = 1; i <= 14; i++) {
    const reply = await peer.context.request.post("/api/v1/chat/send", { headers,
      data: { conversation: conversation!.conversation, key: randomUUID(), body: i + " · " + text.repeat(4) } });
    expect(reply.status(), await reply.text()).toBe(200);
  }
}

for (const viewport of [{ width: 1366, height: 768 }, { width: 2560, height: 1440 }]) {
  test("055 A8 · " + viewport.width + "×" + viewport.height + " collapsed and expanded chat", async ({ browser, baseURL }, info) => {
    test.setTimeout(100_000);
    const world = await createPlayer(browser, baseURL, viewport);
    const peer = await createPlayer(browser, baseURL, { width: 800, height: 480 });
    const { page } = world;
    const tag = viewport.width + "x" + viewport.height;
    const states = [];
    const checks: Awaited<ReturnType<typeof wheelOverlay>>[] = [];
    const faults: { name: string; error: string }[] = [];
    const record = async (name: string, action: () => Promise<void>) => {
      try { await action(); } catch (error) { faults.push({ name, error: String(error) }); }
    };
    const dock = page.getByTestId("chat-dock");
    const toggle = page.getByTestId("chat-toggle");
    const center = viewport.width === 1366 ? { x: 61, y: 35 } : { x: 66, y: 37 };
    const nearby = { x: center.x + 2, y: center.y };
    try {
      await observeCanvas(world.context);
      await openWorld(page);
      await teleport(page, center);
      await openWorld(peer.page);
      await teleport(peer.page, nearby);
      await expect(page.getByTestId("minimap-coords")).toHaveText("(" + center.x + ", " + center.y + ")");
      await expect(page.locator('[data-testid="visible-avatar"][data-account="' + peer.account + '"]')).toHaveCount(1);
      await record("chat fixture", async () => { await configureChat(world, peer); });
      if (await dock.getAttribute("data-expanded") === "true") await toggle.click();
      for (const expanded of [false, true]) {
        const stateName = expanded ? "expanded" : "collapsed";
        if (expanded) await toggle.click();
        await expect(dock).toHaveAttribute("data-expanded", String(expanded));
        if (expanded) {
          await record(stateName + " open seeded conversation", async () => {
            await page.getByTestId("conversation-item").first().click({ timeout: 3500 });
            await expect(page.getByTestId("message-body").filter({ hasText: "世界验收" })).toHaveCount(14, { timeout: 3500 });
          });
        }
        states.push({ name: stateName, snapshot: await layout(page) });
        await page.screenshot({ path: pathFor(info, "a8-" + tag + "-" + stateName + ".png") });
        const tryWheel = async (name: string, surface: Locator, dy?: number) => {
          await record(stateName + " " + name, async () => { checks.push(await wheelOverlay(page, stateName + " " + name, surface, dy)); });
        };
        if (!expanded) await tryWheel("chat widget", dock);
        else {
          await tryWheel("chat history", page.getByLabel("聊天记录"), -420);
          await record(stateName + " chat conversation list", async () => {
            await page.getByTestId("chat-back").click({ timeout: 3500 });
            await tryWheel("conversation list", page.getByLabel("聊天会话"));
          });
          await record(stateName + " chat contacts", async () => {
            await page.getByTestId("chat-contacts").click();
            await tryWheel("contacts", page.getByTestId("chat-contacts-view"));
            await page.getByTestId("chat-contacts").click();
          });
          await record(stateName + " chat requests", async () => {
            await page.getByTestId("chat-requests-tab").click();
            await tryWheel("requests", page.getByTestId("requests-view"));
            await page.getByTestId("chat-requests-tab").click();
          });
        }
        await record(stateName + " large map", async () => {
          await page.getByTestId("minimap").getByRole("button").click();
          const largeMap = page.getByTestId("big-map-viewport");
          const surface = page.getByTestId("big-map-surface");
          try {
            const initial = (await surface.boundingBox())?.width ?? 0;
            await tryWheel("large-map zoom in", largeMap, -180);
            await expect.poll(async () => (await surface.boundingBox())?.width ?? 0).toBeGreaterThan(initial);
            const zoomed = (await surface.boundingBox())?.width ?? 0;
            await tryWheel("large-map zoom out", largeMap, 180);
            await expect.poll(async () => (await surface.boundingBox())?.width ?? 0).toBeLessThan(zoomed);
          } finally {
            await page.keyboard.press("Escape");
          }
        });
        await record(stateName + " player card", async () => {
          const position = await pointFor(page, center, nearby);
          await page.mouse.click(position.x, position.y);
          try { await tryWheel("player card", page.getByTestId("player-popover")); }
          finally { await page.keyboard.press("Escape"); }
        });
        await record(stateName + " nearby player list", async () => {
          await page.getByTestId("acquaint-button").click();
          try { await tryWheel("nearby player list", page.getByTestId("acquaint-picker").locator("ul")); }
          finally { await page.keyboard.press("Escape"); }
        });
        await record(stateName + " draw-circle dialog", async () => {
          await page.getByTestId("circle-draw").click();
          try { await tryWheel("draw-circle dialog", page.getByTestId("circle-draw-dialog")); }
          finally { await page.keyboard.press("Escape"); }
        });
      }
      save(info, "a8-" + tag + "-layout.json", { Chromium: browser.version(), viewport, states, checks, faults });
      expect.soft(faults).toEqual([]);
      expect.soft(checks).toHaveLength(15);
      for (const { name, snapshot } of states) {
        expect.soft(snapshot.browser).toEqual({ ...viewport, dpr: 1 });
        expect.soft(snapshot.root, name).toEqual({ clientWidth: viewport.width, clientHeight: viewport.height,
          scrollWidth: viewport.width, scrollHeight: viewport.height });
        expect.soft(snapshot.body, name).toEqual({ scrollWidth: viewport.width, scrollHeight: viewport.height });
        expect.soft([snapshot.scrollX, snapshot.scrollY], name).toEqual([0, 0]);
        const viewportTileSize = Math.min(snapshot.canvasRect.width / 25, snapshot.canvasRect.height / 15);
        expect.soft(snapshot.tileCssPx[0], name + " horizontal tile scale").toBeCloseTo(viewportTileSize, 2);
        expect.soft(snapshot.tileCssPx[1], name + " vertical tile scale").toBeCloseTo(viewportTileSize, 2);
        const [columns, rows] = snapshot.visibleTileSpan;
        expect.soft(columns!, name + " visible columns").toBeGreaterThanOrEqual(25 - 0.05);
        expect.soft(rows!, name + " visible rows").toBeGreaterThanOrEqual(15 - 0.05);
        expect.soft(Math.min(Math.abs(columns! - 25), Math.abs(rows! - 15)), name + " one exact fitted axis").toBeLessThan(0.05);
      }
      for (const { name, before, after, overlayBefore, overlayAfter, events } of checks) {
        expect.soft(overlayBefore.ownHit, name).toBe(true);
        expect.soft(events.some(event => event.trusted), name).toBe(true);
        expect.soft(after, name + " wheel did not change canvas or document layout").toEqual(before);
        if (name === "expanded chat history") {
          expect.soft(overlayBefore.height, name).toBeGreaterThan(overlayBefore.clientHeight);
          expect.soft(overlayAfter.y, name).toBeLessThan(overlayBefore.y);
        }
      }
    } finally {
      await Promise.all([world.context.close(), peer.context.close()]);
    }
  });
}
