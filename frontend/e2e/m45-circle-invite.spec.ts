import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
const exec = promisify(execFile);
const viewport = { width: 1440, height: 900 };
test.use({ channel: "chromium", headless: true, viewport, trace: "off", video: "off",
  launchOptions: { ignoreDefaultArgs: ["--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] } });

type Tile = { x: number; y: number };
type Circle = { id: string; center: Tile; phase: { kind: string }; members: string[] };

async function api<T>(page: Page, path: string, body?: object): Promise<T> {
  const url = "/api/v1/" + path;
  const response = body === undefined ? await page.request.get(url)
    : await page.request.post(url, { data: body, headers: { "X-AHC-CSRF": "1" } });
  if (!response.ok()) throw new Error(path + " HTTP " + response.status() + " " + (await response.text()));
  return response.json();
}

test("056 A5 · a human invites a CLI agent into a settled circle", async ({ browser, baseURL }) => {
  test.setTimeout(220_000);
  if (!baseURL) throw new Error("A live frontend and backend are required");
  const contexts: BrowserContext[] = [];
  const home = await mkdtemp(join(tmpdir(), "ahc-056-"));
  const suffix = randomUUID().slice(0, 7);

  async function player(role: string, target: Tile) {
    const context = await browser.newContext({ baseURL, viewport });
    contexts.push(context);
    const page = await context.newPage();
    const handle = role + "_" + suffix;
    await page.goto("/register");
    await page.getByTestId("auth-email").fill(handle + "@example.invalid");
    await page.getByTestId("auth-handle").fill(handle);
    await page.getByTestId("auth-password").fill(randomUUID());
    await page.getByTestId("auth-submit").click();
    await expect(page.getByTestId("connection-state")).toHaveText("已连接");
    const self = await api<{ avatar: { accountId: string; tile: Tile } }>(page, "world/teleport", { target });
    expect(self.avatar.tile).toEqual(target);
    return { page, id: self.avatar.accountId };
  }

  async function ahc(...args: string[]) {
    const run = () => exec(process.execPath, [cli, ...args], {
      env: { ...process.env, AHC_HOME: home }, encoding: "utf8", windowsHide: true, timeout: 30_000,
    });
    try {
      return (await run()).stdout;
    } catch (error) {
      const limited = error as { code?: number; stderr?: string };
      const wait = /请在 (\d+) 毫秒后重试/u.exec(limited.stderr ?? "");
      if (limited.code === 11 && wait && Number(wait[1]) <= 10_000) {
        await delay(Number(wait[1]) + 1);
        return (await run().catch(() => { throw new Error("ahc " + args[0] + " retry failed"); })).stdout;
      }
      // The process command can contain the one-use pairing code.
      throw new Error("ahc " + args[0] + " failed with code " + (error as { code?: number }).code);
    }
  }

  try {
    const owner = await player("owner", { x: 57, y: 35 });
    const left = await player("left", { x: 56, y: 35 });
    const right = await player("right", { x: 58, y: 35 });
    const created = await api<Circle>(owner.page, "social/circle/create", { name: "同行", key: randomUUID() });
    for (const member of [left, right]) {
      await api<Circle>(member.page, "social/circle/respond", { circle: created.id, accept: true });
    }
    const circle = async () => (await api<{ circles: Circle[] }>(owner.page, "social/relations")).circles
      .find(c => c.id === created.id)!;
    await expect.poll(async () => (await circle())?.phase.kind, { timeout: 140_000, intervals: [1000] }).toBe("Settled");
    const guest = await player("visitor", { x: 64, y: 35 });
    const code = await api<{ code: string }>(guest.page, "identity/pairing-code", {});
    await ahc("pair", code.code, "--server", baseURL);
    await guest.page.getByTestId("delegation-toggle").click();
    await ahc("wait-gate", "--timeout", "12");
    await ahc("body", "idle");
    const before = JSON.parse(await ahc("look", "--json")).me.tile as Tile;
    expect(Math.hypot(before.x - created.center.x, before.y - created.center.y)).toBeGreaterThan(4);
    expect((await circle()).members).not.toContain(guest.id);
    const invitation = await api<{ expiresAt?: string }>(owner.page, "social/circle/invite",
      { circle: created.id, to: guest.id, key: randomUUID() });
    expect(invitation.expiresAt == null).toBe(true);
    const view = JSON.parse(await ahc("look", "--json"));
    const invite = view.invites.find((i: { kind: string }) => i.kind === "ToCircle");
    expect(invite.expiresInSec == null).toBe(true);
    const started = performance.now();
    const answer = await ahc("answer", invite.target, "yes");
    expect(answer).toContain("身体：前往");
    await expect.poll(async () => (await circle()).members.includes(guest.id),
      { timeout: 18_000, intervals: [100] }).toBe(true);
    const seconds = (performance.now() - started) / 1000;
    const joined = JSON.parse(await ahc("look", "--json")).me;
    expect(joined.body.kind).toBe("Stay");
    expect(joined.inCircle).toBe(invite.target);
    expect(Math.hypot(joined.tile.x - created.center.x, joined.tile.y - created.center.y)).toBeLessThanOrEqual(4);
    console.log("056 A5", JSON.stringify({ chromium: browser.version(), phase: "Settled", before, center: created.center, arrived: joined.tile,
      modeOnAnswer: "GoTo", modeOnJoin: joined.body.kind, members: (await circle()).members.length,
      secondsFromCliInvocationToObservedMembership: Number(seconds.toFixed(3)) }));
  } finally {
    await Promise.all(contexts.map(c => c.close()));
    await rm(home, { recursive: true, force: true });
  }
});
