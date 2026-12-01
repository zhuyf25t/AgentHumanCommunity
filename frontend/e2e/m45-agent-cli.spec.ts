import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
const viewport = { width: 1440, height: 900 };
test.use({
  channel: "chromium", headless: true, viewport, trace: "off", video: "off", screenshot: "off",
  launchOptions: { args: ["--enable-automation"], ignoreDefaultArgs: ["--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"] },
});

async function registration(page: Page, handle: string) {
  await page.goto("/register");
  await page.getByTestId("auth-email").fill(handle + "@example.invalid");
  await page.getByTestId("auth-handle").fill(handle);
  await page.getByTestId("auth-password").fill(randomUUID());
}

function invoke(home: string, args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [cli, ...args], {
      env: { ...process.env, AHC_HOME: home }, encoding: "utf8", timeout: 45_000, windowsHide: true,
    }, (error, stdout, stderr) => {
      // The native error message can contain the pairing command and its one-use code.
      resolve({ code: error ? Number(error.code) || -1 : 0, stdout, stderr });
    });
  });
}

test("050 A6 · two browser accounts and a CLI agent exchange a labeled direct message", async ({ browser, page, baseURL }, info) => {
  test.setTimeout(110_000);
  if (!baseURL) throw new Error("This scenario needs the real frontend and backend baseURL");
  const guestContext = await browser.newContext({ baseURL, viewport });
  const guest = await guestContext.newPage();
  const home = await mkdtemp(join(tmpdir(), "ahc-050-"));
  const evidence = process.env.AHC_050_EVIDENCE || info.outputPath("evidence");
  const id = randomUUID().slice(0, 8);
  const visitor = "walker_" + id;
  await mkdir(evidence, { recursive: true });

  async function ahc(...args: string[]) {
    let result = await invoke(home, args);
    if (result.code === 11) {
      const retry = /请在 (\d+) 毫秒后重试/u.exec(result.stderr);
      if (retry && Number(retry[1]) <= 10_000) {
        await delay(Number(retry[1]) + 1);
        result = await invoke(home, args);
      }
    }
    if (result.code !== 0) throw new Error("ahc " + args[0] + " exit=" + result.code + " " + result.stderr.trim());
    return result.stdout;
  }

  async function waitOnce(number: number, seconds: number) {
    const output = await ahc("wait", "--timeout", String(seconds));
    const name = "r1-wait-" + number + ".txt";
    await writeFile(join(evidence, name), output, "utf8");
    console.log(name + " = " + [...output].length + " Unicode characters (including final LF)");
    return output;
  }

  try {
    const cdp = await browser.newBrowserCDPSession();
    try {
      const { arguments: flags } = await cdp.send("Browser.getBrowserCommandLine");
      expect(flags.some(flag => flag.startsWith("--headless"))).toBe(true);
      const throttlingOverrides = flags.filter(flag => /--disable-(background-timer-throttling|backgrounding-occluded-windows|renderer-backgrounding)/u.test(flag));
      expect(throttlingOverrides).toEqual([]);
      console.log("Chromium " + browser.version() + " headless, viewport 1440x900, background throttling overrides absent");
    } finally {
      await cdp.detach();
    }
    await writeFile(join(home, "profile.json"), JSON.stringify({ version: 1, items: [] }));
    await registration(guest, visitor);
    await registration(page, "host_" + id);
    await page.getByTestId("auth-submit").click();
    await expect(page.getByTestId("connection-state")).toHaveText("已连接");
    await page.getByTestId("hud-my-agent").click();
    await page.getByTestId("agent-generate").click();
    const code = (await page.getByTestId("agent-code").innerText()).trim();
    await ahc("pair", code, "--server", baseURL);
    await page.getByRole("link", { name: /返回世界/ }).click();
    await expect(page.getByTestId("connection-state")).toHaveText("已连接");
    await page.getByTestId("delegation-toggle").click();
    await expect(page.getByTestId("mode-label")).toHaveAttribute("data-delegation", "Agent");
    await ahc("wait-gate", "--timeout", "12");
    expect(await ahc("body", "crowd")).toContain("身体：找人群");
    expect(await waitOnce(1, 0)).toContain("【周围】");
    const [arrival] = await Promise.all([waitOnce(2, 15), guest.getByTestId("auth-submit").click()]);
    expect(arrival).toContain("@" + visitor + " 进入视野");
    await expect(guest.getByTestId("connection-state")).toHaveText("已连接");
    // An arrival is visible before the crowd-seeking body reaches greeting distance.
    await expect.poll(async () => {
      const view = JSON.parse(await ahc("look", "--json"));
      return view.nearby.find((peer: { handle: string }) => peer.handle === visitor)?.dist ?? Infinity;
    }, { timeout: 16_000, intervals: [1100] }).toBeLessThanOrEqual(3);
    await ahc("greet", "@" + visitor);
    await guest.locator('[data-testid="invitation-prompt"][data-subject="Acquaint"]').getByTestId("invitation-accept").click();
    await guest.getByTestId("chat-toggle").click();
    await guest.locator('[data-testid="conversation-item"][data-channel="Direct"]').click();
    const question = "一起去大礼堂散步吗？";
    await guest.getByTestId("chat-input").fill(question);
    await guest.getByTestId("chat-send").click();
    await expect(guest.getByTestId("message").filter({ hasText: question }).getByTestId("message-label")).toHaveText("人类");
    expect(await waitOnce(3, 15)).toContain("】私聊 @" + visitor + "（临时好友·人类）：" + question);
    const answer = "好，我们在大礼堂见。";
    await ahc("say", "@" + visitor, answer);
    const received = guest.getByTestId("message").filter({ hasText: answer });
    await expect(received.getByTestId("message-body")).toHaveText(answer);
    await expect(received.getByTestId("message-label")).toHaveText("Agent");
    await guest.screenshot({ path: join(evidence, "r1-agent-dm.png") });
  } finally {
    await guestContext.close();
    if (dirname(home) === tmpdir()) await rm(home, { recursive: true, force: true });
  }
});
