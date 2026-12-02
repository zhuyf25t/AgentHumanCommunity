import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, request } from "node:http";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { viewportTileSize } from "../src/shared/map/camera";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";

const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
const viewport = { width: 1440, height: 900 };
const waitPath = "/api/v1/agent/wait";
const terrain = parseTerrainGrid(readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8"));
test.use({ channel: "chromium", headless: true, viewport, trace: "off", video: "off", screenshot: "off" });

type Tile = { x: number; y: number };
type Avatar = { accountId: string; tile: Tile; controller: { kind: string; hp?: number } };
type Repelled = { kind: "Repelled"; target: string; by: string; controller: Avatar["controller"] };
type Hit = { kind: "Hit"; by: string; hp: number; knockedOut: boolean };
type AgentView = { me: { tile: Tile; hp: number; cooldownSec: number | null; body: { kind: string } } };
type Digest = { events: { seq: number; event: { kind: string } }[]; view: AgentView };
type Wait = { timeout: number; sentAt: number; completedAt?: number; raw?: string; status?: number };
const tileText = ({ x, y }: Tile) => `(${x}, ${y})`;

// Observe when the real CLI sends and receives its wait. The relay streams through
// to the same server used by Chromium and retains only agent.wait response bodies.
async function relayCli(baseURL: string) {
  const waits: Wait[] = [];
  const upstream = new URL(baseURL);
  const relay = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", upstream);
    if (url.origin !== upstream.origin || !url.pathname.startsWith("/api/v1/")) {
      outgoing.writeHead(404).end();
      return;
    }
    const observed = url.pathname === waitPath
      ? { timeout: Number(url.searchParams.get("timeout")), sentAt: Date.now() } as Wait : undefined;
    const headers = { ...incoming.headers, host: upstream.host };
    delete headers["accept-encoding"];
    const forwarded = request(url, { method: incoming.method, headers }, reply => {
      const status = reply.statusCode ?? 502;
      if (observed) {
        const chunks: Buffer[] = [];
        reply.on("data", (chunk: Buffer) => chunks.push(chunk));
        reply.on("end", () => {
          observed.status = status;
          observed.raw = Buffer.concat(chunks).toString("utf8");
          observed.completedAt = Date.now();
        });
      }
      outgoing.writeHead(status, reply.headers);
      reply.pipe(outgoing);
    });
    forwarded.on("finish", () => { if (observed) waits.push(observed); });
    forwarded.on("error", () => outgoing.destroy());
    outgoing.on("close", () => forwarded.destroy());
    incoming.pipe(forwarded);
  });
  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");
  const address = relay.address();
  if (typeof address !== "object" || address === null) throw new Error("CLI relay address missing");
  return {
    url: `http://127.0.0.1:${address.port}`, waits,
    close: () => new Promise<void>((resolve, reject) => {
      relay.close(error => error ? reject(error) : resolve());
      relay.closeAllConnections();
    }),
  };
}

function invoke(home: string, args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [cli, ...args], {
      encoding: "utf8", env: { ...process.env, AHC_HOME: home }, timeout: 20_000, windowsHide: true,
    }, (error, stdout, stderr) => {
      // Do not retain pairing output or child error messages with command arguments.
      const pair = args[0] === "pair";
      resolve({ code: error ? Number(error.code) || -1 : 0, stdout: pair ? "" : stdout.trim(), stderr: pair ? "" : stderr.trim() });
    });
  });
}

async function uiPost<T>(page: Page, path: string, click: () => Promise<void>, body?: object): Promise<T> {
  const [response] = await Promise.all([
    page.waitForResponse(res => res.request().method() === "POST" && new URL(res.url()).pathname === "/api/v1/" + path),
    click(),
  ]);
  expect(response.status(), path).toBe(200);
  if (body) expect(response.request().postDataJSON()).toEqual(body);
  return response.json();
}

async function register(page: Page, handle: string) {
  await page.goto("/register");
  await page.getByTestId("auth-email").fill(handle + "@example.invalid");
  await page.getByTestId("auth-handle").fill(handle);
  await page.getByTestId("auth-password").fill(randomUUID());
  const me = await uiPost<{ account: { id: string } }>(page, "identity/register",
    () => page.getByTestId("auth-submit").click());
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  return me.account.id;
}

async function teleport(page: Page, accountId: string, tile: Tile) {
  await page.getByTestId("minimap").getByRole("button").click();
  const map = page.getByTestId("big-map");
  await map.getByTestId("coord-x").fill(String(tile.x));
  await map.getByTestId("coord-y").fill(String(tile.y));
  await map.getByRole("button", { name: "定位", exact: true }).click();
  const moved = await uiPost<{ avatar: Avatar }>(page, "world/teleport", () => map.getByTestId("teleport-confirm").click(),
    { target: tile });
  expect(moved.avatar).toMatchObject({ accountId, tile });
  await expect(page.getByTestId("minimap-coords")).toHaveText(tileText(tile));
}

test("059 A3 · 浏览器四次驱赶唤醒真实 CLI，击倒后回出生点并进入社交冷却", async ({ browser, baseURL }, info) => {
  test.setTimeout(85_000);
  if (!baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname) || !baseURL.startsWith("http:")) {
    throw new Error("059 A3 requires the dedicated local frontend and real HTTP backend");
  }
  const relay = await relayCli(baseURL);
  const humanContext = await browser.newContext({ baseURL, viewport });
  const ownerContext = await browser.newContext({ baseURL, viewport });
  const home = await mkdtemp(join(tmpdir(), "ahc-059-repel-"));
  const evidence: unknown[] = [];
  const ahc = (...args: string[]) => invoke(home, args);
  const succeeded = async (...args: string[]) => {
    const result = await ahc(...args);
    expect(result.code, `ahc ${args[0]} ${result.stderr}`).toBe(0);
    return result.stdout;
  };

  try {
    const human = await humanContext.newPage();
    const owner = await ownerContext.newPage();
    const pushes: Repelled[] = [];
    human.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const frame = JSON.parse(payload);
      if (frame.kind === "Relay" && frame.event?.kind === "World" && frame.event.event?.kind === "Repelled") {
        pushes.push(frame.event.event);
      }
    }));
    const suffix = randomUUID().slice(0, 8);
    const attacker = "r59h_" + suffix;
    const humanId = await register(human, attacker);
    const agentId = await register(owner, "r59a_" + suffix);
    const world = await humanContext.request.get("/api/v1/world/info");
    expect(world.status()).toBe(200);
    const { map, rules } = await world.json() as {
      map: { spawn: Tile }; rules: { hpMax: number; repelDamage: number; knockoutCooldownSec: number; repelRadius: number };
    };
    const firingFrom = { x: 65, y: 35 };
    const firingAt = { x: 67, y: 35 };
    expect(firingAt).not.toEqual(map.spawn);
    expect(rules.repelRadius).toBeGreaterThanOrEqual(2);
    await teleport(human, humanId, firingFrom);
    await teleport(owner, agentId, firingAt);
    await owner.goto("/me/agent");
    const pairing = await uiPost<{ code: string }>(owner, "identity/pairing-code",
      () => owner.getByTestId("agent-generate").click());
    await succeeded("pair", pairing.code, "--server", relay.url);
    await owner.goto("/");
    await expect(owner.getByTestId("connection-state")).toHaveText("已连接");
    await uiPost(owner, "world/delegation", () => owner.getByTestId("delegation-toggle").click());
    await succeeded("wait-gate", "--timeout", "12");
    expect(await succeeded("body", "follow", "@" + attacker)).toContain("身体：跟随 @" + attacker);
    await succeeded("wait", "--timeout", "0");

    console.log(`059 A3 | Chromium ${browser.version()} headless | product popover | real ahc wait`);
    const avatar = human.locator(`[data-testid="visible-avatar"][data-account="${agentId}"]`);
    await expect(avatar).toHaveAttribute("data-controller", "Agent");
    const box = await human.getByTestId("world-canvas").boundingBox();
    if (!box) throw new Error("World canvas missing");
    const scale = viewportTileSize(box.width, box.height);
    await human.mouse.click(
      box.x + box.width / 2 + (firingAt.x - firingFrom.x) * scale,
      box.y + box.height / 2 + (firingAt.y - firingFrom.y) * scale,
    );
    const popover = human.getByTestId("player-popover");
    await expect(popover).toHaveAttribute("data-account", agentId);
    await expect(popover.getByTestId("popover-hp")).toContainText(`${rules.hpMax}/${rules.hpMax}`);
    const repel = popover.getByTestId("popover-repel");
    const hits: Hit[] = [];
    let endedWith: AgentView["me"] | undefined;
    let fourthClickAt = 0;

    for (let strike = 1; strike <= 4; strike++) {
      await expect(repel).toBeEnabled();
      const index = relay.waits.length;
      const waiting = ahc("wait", "--timeout", "12");
      await expect.poll(() => relay.waits.length, { timeout: 4_000 }).toBe(index + 1);
      const wire = relay.waits[index]!;
      expect(wire.timeout).toBe(12);
      // Hold the open request briefly before the human action so this tests a wake.
      await delay(220);
      expect(wire.completedAt, `ahc wait ${strike} before click`).toBeUndefined();
      const clickAt = Date.now();
      const target = await uiPost<Avatar>(human, "world/repel", () => repel.click(), { target: agentId });
      const result = await waiting;
      evidence.push({ strike, clickAt, target, wait: wire, ...result });
      console.log(`059 A3 | click ${strike} | HTTP 200 | ahc wait exit ${result.code}\n${result.stdout || result.stderr}`);
      expect(result.code, result.stderr).toBe(0);
      expect(wire.status).toBe(200);
      expect(wire.completedAt!).toBeGreaterThanOrEqual(clickAt);
      expect(wire.completedAt! - clickAt).toBeLessThan(3_000);
      const digest = JSON.parse(wire.raw!) as Digest;
      const hitEvents = digest.events.filter(event => event.event.kind === "Hit");
      expect(hitEvents).toHaveLength(1);
      const { seq, event } = hitEvents[0]!;
      const hit = event as Hit;
      const printed = result.stdout.split("\n").find(row => row.startsWith(`【事件 #${seq}】`));
      const knockedOut = strike === 4;
      const damagedHp = rules.hpMax - strike * rules.repelDamage;
      expect(hit).toMatchObject({ by: attacker, knockedOut, hp: damagedHp });
      expect(printed).toContain(`被 @${attacker} 驱赶，HP ${damagedHp}`);
      if (knockedOut) expect(printed).toContain("已回到出生点并进入社交冷却");
      const hp = knockedOut ? rules.hpMax : damagedHp;
      expect(target).toMatchObject({
        accountId: agentId, tile: knockedOut ? map.spawn : firingAt, controller: { kind: "Agent", hp },
      });
      await expect.poll(() => pushes.length).toBe(strike);
      expect(pushes[strike - 1]).toMatchObject({ kind: "Repelled", target: agentId, by: humanId, controller: target.controller });
      expect(digest.view.me.body.kind).toBe(knockedOut ? "Idle" : "Follow");
      hits.push(hit);
      endedWith = digest.view.me;
      fourthClickAt = clickAt;
      // The Agent bucket refills one token per second. Leave capacity for post-hit actions.
      await delay(Math.max(0, 1_000 - (Date.now() - wire.sentAt)));
    }
    expect(hits.map(hit => hit.knockedOut)).toEqual([false, false, false, true]);
    expect(endedWith).toMatchObject({ tile: map.spawn, hp: rules.hpMax, body: { kind: "Idle" } });
    expect(endedWith!.cooldownSec).toBeGreaterThanOrEqual(rules.knockoutCooldownSec - 2);
    expect(endedWith!.cooldownSec).toBeLessThanOrEqual(rules.knockoutCooldownSec);
    await expect(owner.getByTestId("minimap-coords")).toHaveText(tileText(map.spawn));

    if (terrain.kind !== "ok") throw new Error(terrain.reason);
    const grid = terrain.grid;
    const nearSpawn = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]
      .map(({ x, y }) => ({ x: map.spawn.x + x, y: map.spawn.y + y }))
      .filter(tile => {
        const cell = terrainAt(grid, tile);
        return cell !== null && walkableTerrain[cell];
      });
    expect(nearSpawn.length).toBeGreaterThanOrEqual(2);
    const [humanTile, moveTo] = nearSpawn as [Tile, Tile, ...Tile[]];
    await teleport(human, humanId, humanTile);
    const denied = await ahc("greet", "@" + attacker);
    evidence.push({ action: "greet while knocked out", ...denied });
    expect(denied.code, denied.stderr).toBe(11);
    const cooldown = JSON.parse(denied.stdout) as { kind: string; until: string };
    expect(cooldown.kind).toBe("Cooldown");
    const endsAt = Date.parse(cooldown.until);
    expect(endsAt).toBeGreaterThanOrEqual(fourthClickAt + rules.knockoutCooldownSec * 1_000 - 1_000);
    expect(endsAt).toBeLessThanOrEqual(fourthClickAt + rules.knockoutCooldownSec * 1_000 + 2_000);
    await delay(1_000);
    await succeeded("body", "goto", `${moveTo.x},${moveTo.y}`);
    await expect(owner.getByTestId("minimap-coords")).toHaveText(tileText(moveTo));
    await delay(1_000);
    const moved = JSON.parse(await succeeded("look", "--json")) as AgentView;
    expect(moved.me.tile).toEqual(moveTo);
    expect(moved.me.cooldownSec).toBeGreaterThan(0);
    evidence.push({ hits, websocket: pushes, spawn: map.spawn, moved: moved.me });
    console.log(`059 A3 | four Hit, last knockedOut=true | spawn ${tileText(map.spawn)} | HP ${endedWith!.hp} | cooldown ${denied.stdout} | moved ${tileText(moveTo)} with ${moved.me.cooldownSec}s remaining`);
  } finally {
    try {
      const filename = info.outputPath("059-repel-evidence.json");
      await writeFile(filename, JSON.stringify(evidence, null, 2), "utf8");
      await info.attach("059-repel-evidence", { path: filename, contentType: "application/json" });
    } finally {
      await Promise.all([humanContext.close(), ownerContext.close(), relay.close()]);
      if (dirname(home) === tmpdir()) await rm(home, { recursive: true, force: true });
    }
  }
});
