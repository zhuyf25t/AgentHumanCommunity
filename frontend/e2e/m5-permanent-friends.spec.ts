import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
const exec = promisify(execFile);
const headers = { "X-AHC-CSRF": "1" };
test.use({ channel: "chromium", headless: true, trace: "off", video: "off" });

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post("/api/v1/" + path, { data, headers });
  expect(response.status(), path).toBe(200);
  return response.json();
}

async function player(page: Page, handle: string, x: number) {
  await page.goto("/register");
  await page.getByTestId("auth-email").fill(handle + "@example.invalid");
  await page.getByTestId("auth-handle").fill(handle);
  await page.getByTestId("auth-password").fill(randomUUID());
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  const status = await post(page, "world/teleport", { target: { x, y: 35 } });
  return status.avatar.accountId as string;
}

test("057 A3 · both humans send three DMs and confirm promotion after a CLI agent is refused", async ({ page: a, browser, baseURL }) => {
  test.setTimeout(65_000);
  if (!baseURL) throw new Error("A running frontend and backend are required");
  const second = await browser.newContext({ baseURL });
  const home = await mkdtemp(join(tmpdir(), "ahc-057-"));
  async function ahc(...args: string[]) {
    try {
      const result = await exec(process.execPath, [cli, ...args], {
        env: { ...process.env, AHC_HOME: home }, encoding: "utf8", windowsHide: true, timeout: 25_000,
      });
      return { code: 0, output: result.stdout };
    } catch (error) {
      const result = error as { code?: number; stderr?: string; stdout?: string };
      // Pairing codes are single-use credentials. Keep them out of assertion logs.
      return { code: result.code, output: args[0] === "pair" ? "" : (result.stderr ?? "") + (result.stdout ?? "") };
    }
  }

  try {
    const b = await second.newPage();
    const suffix = randomUUID().slice(0, 7);
    const handleA = "first_" + suffix;
    const aId = await player(a, handleA, 57);
    const bId = await player(b, "second_" + suffix, 58);
    await post(a, "social/friend/acquaint", { to: bId, key: randomUUID() });
    const temporary = await post(b, "social/friend/respond", { from: aId, subject: { kind: "Acquaint" }, accept: true });
    const room = temporary.friends[0].conversation;
    expect(temporary.friends[0].progress).toEqual({ mine: 0, theirs: 0, needed: 3 });
    for (const sender of [a, b]) {
      for (const n of [1, 2, 3]) {
        const message = await post(sender, "chat/send", { conversation: room, body: "私聊 " + n, key: randomUUID() });
        expect(message.author).toMatchObject({ kind: "Player", via: "Human" });
      }
    }
    for (const participant of [a, b]) {
      const response = await participant.request.get("/api/v1/social/relations");
      expect(response.status()).toBe(200);
      expect((await response.json()).friends[0].progress).toEqual({ mine: 3, theirs: 3, needed: 3 });
    }
    const invitation = await post(a, "social/friend/promote", { to: bId });
    expect(invitation.subject.kind).toBe("Promote");
    const pairing = await post(b, "identity/pairing-code", {});
    expect((await ahc("pair", pairing.code, "--server", baseURL)).code).toBe(0);
    await b.getByTestId("delegation-toggle").click();
    expect((await ahc("wait-gate", "--timeout", "12")).code).toBe(0);
    const denied = await ahc("answer", "@" + handleA, "yes");
    expect(denied.code).toBe(12);
    expect(denied.output).toContain("Forbidden");
    const inbox = await b.request.get("/api/v1/social/requests");
    expect((await inbox.json()).pending).toContainEqual(invitation);
    await b.getByTestId("delegation-toggle").click();
    const permanent = await post(b, "social/friend/respond", { from: aId, subject: { kind: "Promote" }, accept: true });
    expect(permanent.friends[0]).toMatchObject({ other: aId, conversation: room, tier: { kind: "Permanent" } });
    expect(permanent.friends[0].progress == null).toBe(true);
    const senderView = await a.request.get("/api/v1/social/relations");
    expect((await senderView.json()).friends[0].tier.kind).toBe("Permanent");
    console.log("057 A3: human DMs 3/3, needed 3; ahc answer exit", denied.code,
      "Forbidden; invitation preserved; human acceptance: Permanent for both accounts");
  } finally {
    await second.close();
    await rm(home, { recursive: true, force: true });
  }
});
