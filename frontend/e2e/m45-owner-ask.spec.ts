import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, request as forward } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
test.use({ channel: "chromium", headless: true, viewport: {width: 1440, height: 900},
  trace: "off", video: "off", launchOptions: { ignoreDefaultArgs: ["--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] } });

type Ask = { id: string; question: string; options: string[]; askedAt: string; expiresAt: string };
type AskEvent = { kind: "AskPosted"; ask: Ask } | { kind: "AskClosed"; id: string };
type Observed = { at: number; event: AskEvent };

function observe(page: Page) {
  const frames: Observed[] = [];
  page.on("websocket", ws => ws.on("framereceived", ({payload}) => {
    const text = typeof payload === "string" ? payload : payload.toString("utf8");
    const frame = JSON.parse(text);
    if (frame.kind === "Relay" && ["AskPosted", "AskClosed"].includes(frame.event?.kind))
      frames.push({ at: performance.now(), event: frame.event });
  }));
  return frames;
}

test("054 A3/A4 · fifty real CLI questions, owner HTTP answers and private WebSocket relays", async ({page, baseURL, browser}, info) => {
  test.setTimeout(210_000);
  if (!baseURL) throw new Error("This test needs the live frontend and backend");
  const upstream = new URL(baseURL);
  const home = await mkdtemp(join(tmpdir(), "ahc-054-"));
  const out = process.env.AHC_054_EVIDENCE || info.outputPath("evidence");
  const samples: number[] = [];
  const frameLog: object[] = [];
  const ownerFrames = observe(page);
  let waitForwarded: (() => void) | undefined;
  let askSentAt = 0;

  // Forward every CLI request unchanged to the real server. Observing the outgoing long poll
  // lets the owner answer a waiting process without including process startup in the latency.
  const proxy = createServer((incoming, response) => {
    const path = incoming.url ?? "";
    if (!path.startsWith("/api/v1/")) { response.writeHead(404).end(); return; }
    const next = forward(new URL(path, upstream), {
      method: incoming.method, headers: { ...incoming.headers, host: upstream.host },
    }, real => { response.writeHead(real.statusCode!, real.headers); real.pipe(response); });
    next.on("error", () => response.destroy());
    next.on("finish", () => {
      if (path.startsWith("/api/v1/agent/act")) askSentAt = performance.now();
      if (path.startsWith("/api/v1/agent/wait?")) waitForwarded?.();
    });
    incoming.pipe(next);
  });

  async function ahc(...args: string[]) {
    try {
      const result = await exec(process.execPath, [cli, ...args], {
        env: {...process.env, AHC_HOME: home}, encoding: "utf8", windowsHide: true, timeout: 30_000,
      });
      return {text: result.stdout, returned: performance.now()};
    } catch (error) {
      // A native process error can include the pairing command; expose only its status.
      throw new Error("ahc " + args[0] + " exited " + (error as {code?: number}).code);
    }
  }

  const headers = { "X-AHC-CSRF": "1" };
  try {
    await mkdir(out, {recursive: true});
    await writeFile(join(home, "profile.json"), JSON.stringify({version: 1, items: []}));
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(0, "127.0.0.1", resolve);
    });
    const address = proxy.address();
    if (!address || typeof address === "string") throw new Error("No loopback HTTP port");
    const name = "owner_" + randomUUID().slice(0, 7);
    await page.goto("/register");
    await page.getByTestId("auth-email").fill(name + "@example.invalid");
    await page.getByTestId("auth-handle").fill(name);
    await page.getByTestId("auth-password").fill(randomUUID());
    await page.getByTestId("auth-submit").click();
    await expect(page.getByTestId("connection-state")).toHaveText("已连接");
    const second = await page.context().newPage();
    const otherFrames = observe(second);
    await second.goto(page.url());
    await expect(second.getByTestId("connection-state")).toHaveText("已连接");

    const pairing = await page.request.post("/api/v1/identity/pairing-code", {headers});
    expect(pairing.status()).toBe(200);
    await ahc("pair", (await pairing.json()).code, "--server", "http://127.0.0.1:" + address.port);
    await page.getByTestId("delegation-toggle").click();
    await ahc("wait-gate", "--timeout", "12");
    await ahc("wait", "--timeout", "0");

    let earliest = 0;
    for (let n = 1; n <= 50; n++) {
      // Respect the ordinary Agent token bucket (two requests per question).
      await delay(Math.max(0, earliest - performance.now()));
      earliest = performance.now() + 2100;
      const question = "第" + n + "次，约哪天？";
      const options = ["周三", "周四"];
      const sent = await ahc("ask", question, ...options);
      const pending = await page.request.get("/api/v1/agent/asks");
      expect(pending.status()).toBe(200);
      const asks = (await pending.json()) as Ask[];
      expect(asks).toHaveLength(1);
      const ask = asks[0]!, ref = ask.id.slice(0, 8);
      expect(ask.question).toBe(question);
      expect(ask.options).toEqual(options);
      expect(sent.text.trimEnd()).toBe("已请示主人 [" + ref + "]：" + question + "（选项：周三 / 周四）");
      const forwarded = new Promise<void>(resolve => { waitForwarded = resolve; });
      const waiting = ahc("wait", "--timeout", "8");
      // Surface an early process failure instead of waiting indefinitely for a request.
      await Promise.race([forwarded, waiting.then(() => { throw new Error("wait returned before its HTTP long poll"); })]);
      waitForwarded = undefined;
      const choice = n % 2;
      const start = performance.now();
      const [answer, received] = await Promise.all([
        page.request.post("/api/v1/agent/asks/answer", {headers, data: {ask: ask.id, choice}}), waiting,
      ]);
      expect(answer.status()).toBe(204);
      expect(received.text).toMatch(new RegExp("【事件 #\\d+】主人回答了请示 \\[" + ref + "\\]：" + options[choice]));
      const elapsed = Math.ceil(received.returned - start);
      samples.push(elapsed);
      await expect.poll(() => [ownerFrames, otherFrames].every(frames => frames.some(f =>
        f.event.kind === "AskClosed" && f.event.id === ask.id)), {timeout: 1000, intervals: [10]}).toBe(true);
      for (const [index, frames] of [ownerFrames, otherFrames].entries()) {
        const posted = frames.find(f => f.event.kind === "AskPosted" && f.event.ask.id === ask.id);
        const closed = frames.find(f => f.event.kind === "AskClosed" && f.event.id === ask.id);
        expect(posted?.event).toEqual({kind: "AskPosted", ask});
        expect(closed?.event).toEqual({kind: "AskClosed", id: ask.id});
        const postMs = Math.ceil(posted!.at - askSentAt), closeMs = Math.ceil(closed!.at - start);
        expect(postMs).toBeLessThanOrEqual(1000);
        expect(closeMs).toBeLessThanOrEqual(1000);
        frameLog.push({round: n, page: index + 1, askMs: postMs, closeMs, posted: posted!.event, closed: closed!.event});
      }
    }
    expect(ownerFrames).toHaveLength(100);
    expect(otherFrames).toHaveLength(100);
    const ordered = [...samples].sort((a,b) => a-b);
    const p95 = ordered[Math.ceil(samples.length * 0.95) - 1];
    const result = {chromium: browser.version(), samples, count: samples.length, min: ordered[0], p50: ordered[24], p95, max: ordered.at(-1)};
    await writeFile(join(out, "r1-latency.json"), JSON.stringify(result, null, 2));
    await writeFile(join(out, "r1-relay.jsonl"), frameLog.map(r => JSON.stringify(r)).join("\n") + "\n");
    console.log("054 A3/A4", JSON.stringify(result), "pageFramePairs=" + frameLog.length);
    expect(p95).toBeLessThanOrEqual(300);
  } finally {
    proxy.closeAllConnections();
    if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    await rm(home, {recursive: true, force: true});
  }
});
