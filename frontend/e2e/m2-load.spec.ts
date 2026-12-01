import { expect, test, type BrowserContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ActorSchema, type Facing, type ServerFrame, type Tile } from "../src/infrastructure/contract";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";

const period = 250;
const duration = 60_000;
const directions: Facing[] = ["N", "E", "S", "W"];
const deltas: Record<Facing, Tile> = { N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 } };
type Sample = { at: number; dir: Facing; from: Tile; target: Tile; blocked: boolean; beforeTile: Tile; beforeFacing?: Facing; reply?: number; correction?: Tile };
type Track = { self?: Tile; facing?: Facing; samples: Sample[]; errors: string[]; events: { at: number; kind: string; tile: Tile; facing?: Facing }[] };

declare global { interface Window { runLoad(at: number): Promise<Track> } }

test("A9 ten independent human Pilots send held random directions for 60 seconds", async ({ browser, baseURL }, info) => {
  test.setTimeout(150_000);
  const parsed = parseTerrainGrid(readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));
  if (parsed.kind !== "ok") throw new Error(parsed.reason);
  const rooms: Tile[] = [];
  // Disjoint regions isolate peer collisions. Include some terrain edges to exercise legitimate Corrections.
  for (let y = 4; y < parsed.grid.height - 4; y += 9) {
    for (let x = 4; x < parsed.grid.width - 4 && rooms.length < 10; x += 9) {
      const t = terrainAt(parsed.grid, { x, y });
      if (t && walkableTerrain[t] && directions.some(d => {
        const n = terrainAt(parsed.grid, { x: x + deltas[d].x, y: y + deltas[d].y });
        return n && walkableTerrain[n];
      })) rooms.push({ x, y });
    }
  }
  expect(rooms).toHaveLength(10);
  const contexts: BrowserContext[] = [];
  try {
    const players = await Promise.all(rooms.map(async (room, i) => {
      const context = await browser.newContext({ baseURL });
      contexts.push(context);
      const handle = "load_" + randomBytes(6).toString("hex");
      const headers = { "X-AHC-CSRF": "1" };
      const reg = await context.request.post("/api/v1/identity/register", {
        headers, data: { handle, email: handle + "@example.invalid", password: randomUUID() },
      });
      expect(reg.status()).toBe(200);
      const id = ActorSchema.parse(await reg.json()).account.id;
      const page = await context.newPage();
      await page.goto("/api/v1/world/info");
      const blocked: string[] = [];
      for (let y = room.y - 3; y <= room.y + 3; y++) for (let x = room.x - 3; x <= room.x + 3; x++) {
        const terrain = terrainAt(parsed.grid, { x, y });
        if (!terrain || !walkableTerrain[terrain]) blocked.push(x + "," + y);
      }
      await page.evaluate(async ({ room, id, i, period, duration, directions, deltas, blocked }) => {
        const track: Track = { samples: [], errors: [], events: [] };
        let pending: Sample | undefined;
        const sameTile = (a: Tile, b: Tile) => a.x === b.x && a.y === b.y;
        let random = (i + 1) * 16807;
        const rng = () => (random = random * 16807 % 2147483647) / 2147483647;
        const socket = new WebSocket(location.origin.replace("http", "ws") + "/ws");
        await new Promise<void>((resolve, reject) => {
          socket.onerror = () => reject(new Error("WebSocket connection failed"));
          socket.onmessage = event => {
            const frame: ServerFrame = JSON.parse(event.data);
            if (frame.kind === "Welcome" && frame.role !== "Pilot") reject(new Error("not Pilot"));
            if (frame.kind === "Status") {
              const avatar = frame.self.avatar;
              if (avatar.accountId !== id) throw new Error("misdirected Status");
              track.self = avatar.tile;
              track.facing = avatar.facing;
              // An immediately accepted queued Walk acknowledges the current stride unchanged.
              // Arrival publications advance the tile; they cannot satisfy the unchanged snapshot case.
              track.events.push({ at: performance.now(), kind: frame.kind, tile: avatar.tile, facing: avatar.facing });
              if (pending && !pending.blocked && ((avatar.facing === pending.dir && sameTile(avatar.tile, pending.from)) ||
                  (avatar.facing === pending.beforeFacing && sameTile(avatar.tile, pending.beforeTile)))) {
                pending.reply = performance.now();
                pending = undefined;
              }
              resolve();
            }
            if (frame.kind === "Correction") {
              const now = performance.now();
              track.events.push({ at: now, kind: frame.kind, tile: frame.tile });
              // A queued collision can be reported by a subsequent world tick, after its initial Status.
              const sample = track.samples.find(s => s.blocked && !s.correction && sameTile(s.from, frame.tile)) ?? pending;
              if (!sample) track.errors.push("unmatched Correction at " + JSON.stringify(frame.tile));
              else {
                sample.correction = frame.tile;
                sample.reply = now;
                if (pending === sample) pending = undefined;
              }
            }
          };
        });
        const response = await fetch("/api/v1/world/teleport", { method: "POST",
          headers: { "Content-Type": "application/json", "X-AHC-CSRF": "1" }, body: JSON.stringify({ target: room }) });
        if (!response.ok) throw new Error("teleport " + response.status);
        track.self = (await response.json()).avatar.tile;
        if (!sameTile(track.self!, room)) throw new Error("teleport fixture landed outside its assigned region");
        Object.assign(window, { runLoad: async (start: number) => {
          let predicted = { ...room };
          let dir: Facing = "E";
          for (let n = 0; n < duration / period; n++) {
            const wait = start + n * period - Date.now();
            if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
            if (pending && pending.reply === undefined && !pending.blocked) track.errors.push("unacknowledged slot " + (n - 1));
            // Keep the same key for short runs and rotate near the edge of this player's region.
            const choices = directions.filter(d => Math.abs(predicted.x + deltas[d].x - room.x) <= 3 &&
              Math.abs(predicted.y + deltas[d].y - room.y) <= 3);
            if (rng() < 0.4 || !choices.includes(dir)) dir = choices[Math.floor(rng() * choices.length)]!;
            const target = { x: predicted.x + deltas[dir].x, y: predicted.y + deltas[dir].y };
            const hitsWall = blocked.includes(target.x + "," + target.y);
            pending = { at: performance.now(), dir, from: predicted, target, blocked: hitsWall, beforeTile: track.self!, beforeFacing: track.facing };
            track.samples.push(pending);
            socket.send(JSON.stringify({ kind: "Walk", dir }));
            if (!hitsWall) predicted = target;
          }
          await new Promise(resolve => setTimeout(resolve, 600));
          socket.close();
          return track;
        } });
      }, { room, id, i, period, duration, directions, deltas, blocked });
      return page;
    }));
    const start = Date.now() + 600;
    const tracks = await Promise.all(players.map(page => page.evaluate(at =>
      window.runLoad(at), start)));
    const summaries = tracks.map(({ samples, errors }, i) => {
      const latency = samples.filter(s => s.reply !== undefined && !s.correction)
        .map(s => s.reply! - s.at).sort((a, b) => a - b);
      let wall = 0, unexplained = 0;
      for (const s of samples.filter(s => s.correction)) {
        const terrain = terrainAt(parsed.grid, s.target);
        if (!terrain || !walkableTerrain[terrain]) wall++;
        else unexplained++;
      }
      return { player: i + 1, sent: samples.length, accepted: latency.length, wall, occupied: 0, unexplained,
        p95: latency[Math.ceil(latency.length * 0.95) - 1], errors };
    });
    const output = JSON.stringify(summaries, null, 2);
    console.log(output);
    const dir = process.env.AHC_E2E_EVIDENCE_DIR;
    writeFileSync(dir ? join(dir, "r2-load-stats.json") : info.outputPath("r2-load-stats.json"), output);
    if (summaries.some(r => r.errors.length || r.unexplained || r.accepted + r.wall !== r.sent)) {
      writeFileSync(dir ? join(dir, "r2-load-trace.json") : info.outputPath("r2-load-trace.json"), JSON.stringify(tracks));
    }
    for (const r of summaries) {
      expect(r.sent).toBe(240);
      expect(r.accepted).toBeGreaterThan(0);
      expect(r.errors).toEqual([]);
      expect(r.unexplained).toBe(0);
      expect(r.accepted + r.wall + r.occupied).toBe(r.sent);
      expect(r.p95).toBeLessThanOrEqual(150);
    }
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});
