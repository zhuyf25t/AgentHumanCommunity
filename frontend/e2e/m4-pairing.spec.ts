import { chromium, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({ browserName: "chromium", viewport, actionTimeout: 7000, trace: "off", video: "off", screenshot: "off",
  launchOptions: { channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded } });

const frontendDir = fileURLToPath(new URL("../", import.meta.url));
const expectedSkillUrl = loadEnv("development", frontendDir, "VITE_AHC_SKILL_URL").VITE_AHC_SKILL_URL
  ?? "https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/main/agent-skill/SKILL.md";
const base = "/api/v1/identity/";
const csrf = { "X-AHC-CSRF": "1" };
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const codePattern = /^[A-Z2-9]{8}$/;
class CheckFailure extends Error {}
function check(ok: unknown, description: string): asserts ok {
  if (!ok) throw new CheckFailure(description);
}
async function until(description: string, predicate: () => Promise<boolean> | boolean, deadline = performance.now() + 7000) {
  do {
    if (await predicate()) return;
    const left = deadline - performance.now();
    if (left <= 0) break;
    await sleep(Math.min(40, left));
  } while (performance.now() <= deadline);
  throw new CheckFailure(description);
}

async function codeOn(page: Page) {
  return page.getByTestId("agent-code").evaluate(el => el.textContent?.trim() ?? "");
}
async function hiddenCode(page: Page) {
  return !await page.getByTestId("agent-code").isVisible() && !await page.getByTestId("agent-prompt").isVisible();
}
async function countdown(page: Page) {
  const raw = await page.getByTestId("agent-countdown").innerText();
  const match = /^(\d{2}):([0-5]\d)$/.exec(raw.trim());
  check(match, "倒计时未显示为 mm:ss");
  return Number(match[1]) * 60 + Number(match[2]);
}

// The raw code and textarea stay hidden throughout capture. Only sanitized display copies are painted.
async function codeScreenshot(page: Page, path: string) {
  const cleanup = await page.evaluateHandle(() => {
    const codeEl = document.querySelector<HTMLElement>('[data-testid="agent-code"]');
    const promptEl = document.querySelector<HTMLTextAreaElement>('[data-testid="agent-prompt"]');
    const code = codeEl?.textContent?.trim();
    if (!codeEl || !promptEl || !code || !/^[A-Z2-9]{8}$/.test(code) || !promptEl.value.includes(code))
      throw new Error("无法安全遮盖两个配对字段");
    const masked = code.slice(0, 2) + "******";
    const maskLayer = document.createElement("div");
    maskLayer.setAttribute("aria-hidden", "true");
    function copy(source: HTMLElement, content: string) {
      const replacement = document.createElement("div");
      const style = getComputedStyle(source);
      for (let i = 0; i < style.length; i++) {
        const key = style.item(i);
        replacement.style.setProperty(key, style.getPropertyValue(key));
      }
      const bounds = source.getBoundingClientRect();
      Object.assign(replacement.style, { position: "fixed", inset: "auto", left: bounds.left + "px", top: bounds.top + "px",
        width: bounds.width + "px", height: bounds.height + "px", boxSizing: "border-box", margin: "0", transform: "none",
        pointerEvents: "none", zIndex: "2147483647", overflow: "hidden" });
      replacement.textContent = content;
      maskLayer.append(replacement);
    }
    copy(codeEl, masked);
    copy(promptEl, promptEl.value.replaceAll(code, masked));
    const style = document.createElement("style");
    style.textContent = '[data-testid="agent-code"], [data-testid="agent-prompt"], [data-testid="agent-command"] { visibility: hidden !important; }';
    maskLayer.append(style);
    document.body.append(maskLayer);
    const dispose = () => maskLayer.remove();
    if (document.body.innerText.includes(code) || [...document.querySelectorAll("input,textarea")]
      .some(field => field.checkVisibility({ visibilityProperty: true }) && (field as HTMLInputElement).value.includes(code))) {
      dispose();
      throw new Error("画面仍含完整配对码，已取消截图");
    }
    return dispose;
  });
  try { await page.screenshot({ path }); }
  finally {
    try { await cleanup.evaluate(dispose => dispose()); } finally { await cleanup.dispose(); }
  }
}

async function agentPair(agent: APIRequestContext, code: string) {
  check((await agent.storageState()).cookies.length === 0, "Agent 上下文带有 Cookie");
  const response = await agent.post(base + "agent/pair", { headers: csrf, data: { code } });
  const received = performance.now();
  check(response.status() === 200, "真实 agent/pair 未返回 200");
  const payload: unknown = await response.json();
  check(typeof payload === "object" && payload !== null && "token" in payload && typeof payload.token === "string" &&
    payload.token.length > 0, "配对成功响应缺少凭证");
  return { token: payload.token, received };
}

test("我的 Agent：配对提示、独立凭证、自动检测、吊销、刷新、过期与取消替换", async ({ browser, page, playwright, baseURL }, info) => {
  test.setTimeout(120_000);
  check(baseURL, "缺少真实 Vite baseURL");
  const origin = new URL(baseURL).origin;
  const dir = process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("pairing");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "r1-pairing-steps.txt");
  writeFileSync(file, "039 A4 | real HTTP | one human browser context + independent cookie-free Agent API context | elapsed_ms: Node monotonic clock\n");
  const start = performance.now();
  const note = (message: string) => appendFileSync(file, `${new Date().toISOString()} elapsed_ms=${(performance.now() - start).toFixed(1)} ${message}\n`);
  async function step(name: string, run: () => Promise<void>) {
    note("STEP " + name + " BEGIN");
    await test.step(name, async () => {
      try { await run(); note("STEP " + name + " PASS"); }
      catch (error) {
        // HTTP error messages, DOM diagnostics and assertion diffs can include request or form data.
        const reason = error instanceof CheckFailure ? error.message : "浏览器或 HTTP 操作未完成";
        note("STEP " + name + " FAIL " + reason);
        throw new Error(name + "：" + reason);
      }
    });
  }
  let phase = "setup";
  const polls: number[] = [];
  let posts = 0;
  const generated: string[] = [];
  const consoleMessages: string[] = [];
  const visited: string[] = [];
  page.on("console", msg => consoleMessages.push(msg.text()));
  page.on("framenavigated", frame => { if (frame === page.mainFrame()) visited.push(frame.url()); });
  page.on("request", req => {
    if (new URL(req.url()).origin !== origin) return;
    const path = new URL(req.url()).pathname;
    if (path === base + "agent" && req.method() === "GET") {
      polls.push(performance.now());
      note(`POLL phase=${phase} method=GET endpoint=identity/agent ordinal=${polls.length}`);
    }
    if (path === base + "pairing-code" && req.method() === "POST") posts++;
  });
  const context = page.context();
  const agent = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  const status = page.getByTestId("agent-status");
  const isPaired = (flag: boolean) => page.evaluate(value =>
    document.querySelector('[data-testid="agent-status"]')?.getAttribute("data-paired") === value, String(flag));
  const account = { handle: "pair_" + randomBytes(4).toString("hex"), password: randomUUID() };
  let activeCode = "", token = "", codeIssuedPollIndex = 0;
  async function issue() {
    await page.getByTestId("agent-generate").click();
    await until("未显示有效配对码", async () => await page.getByTestId("agent-code").isVisible() && codePattern.test(await codeOn(page)));
    activeCode = await codeOn(page);
    generated.push(activeCode);
  }
  async function safeShot(name: string) {
    check(await hiddenCode(page), "截图现场仍含配对表单");
    check(await page.evaluate(values => values.every(v => !document.body.innerText.includes(v) &&
      !Array.from(document.querySelectorAll("input, textarea")).some(el => (el as HTMLInputElement).value.includes(v))), generated),
    "截图现场存在完整配对码");
    await page.screenshot({ path: join(dir, `r1-${name}.png`) });
  }

  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.clock.install();
    const cdp = await browser.newBrowserCDPSession();
    try {
      const { arguments: [exe, ...args] } = await cdp.send("Browser.getBrowserCommandLine");
      check(exe && realpathSync(exe) === realpathSync(chromium.executablePath()), "未使用配套完整 Chromium");
      check(args.some(arg => arg === "--headless" || arg === "--headless=new"), "未使用原生无头模式");
      check(excluded.every(flag => !args.some(arg => arg.split("=")[0] === flag)), "浏览器保留后台反节流参数");
      note(`BROWSER exe=${basename(exe)} version=${browser.version()} headless=true excluded_flags_absent=true viewport=1440x900`);
    } finally { await cdp.detach(); }

    phase = "①";
    await step("① 匿名访问", async () => {
      await page.goto(origin + "/me/agent");
      await until("匿名页面未显示登录提示", () => page.getByTestId("need-login").isVisible());
      check(await page.getByTestId("agent-page").isVisible(), "缺少我的 Agent 页面");
    });

    phase = "②";
    await step("② 注册后从世界进入", async () => {
      const response = await context.request.post(origin + base + "register", {
        headers: csrf, data: { ...account, email: account.handle + "@example.invalid" },
      });
      check(response.status() === 200, "人类测试账号注册失败");
      await page.goto(origin + "/");
      const link = page.getByTestId("hud-my-agent");
      check(await link.getAttribute("href") === "/me/agent", "世界页入口地址不符");
      await link.click();
      await until("新用户未显示未配对状态", () => isPaired(false));
      check((await status.innerText()).includes("还没有配对 Agent"), "未配对状态文案不符");
      await safeShot("unpaired");
    });

    phase = "③";
    await step("③ 配对码、倒计时和复制", async () => {
      await issue();
      codeIssuedPollIndex = polls.length;
      const seconds = await countdown(page);
      check(seconds >= 1795 && seconds <= 1800, "初始倒计时不在 29:55–30:00");
      const contentsMatch = await page.evaluate(skillUrl => {
        const el = document.querySelector<HTMLTextAreaElement>('[data-testid="agent-prompt"]');
        const c = document.querySelector('[data-testid="agent-code"]')?.textContent?.trim();
        if (!el || !el.readOnly || !c) return false;
        const lines = el.value.split("\n");
        return typeof skillUrl === "string" && skillUrl.length > 0 && lines.length >= 3 &&
          lines[0] === `请阅读 ${skillUrl} ，按其中的"接入流程"加入 AgentHumanCommunity。` &&
          lines[1] === "服务器：" + location.origin &&
          lines[2]?.startsWith("配对码：" + c + "（") && /\d{2}:\d{2} 前有效，只能使用一次）$/.test(lines[2]);
      }, expectedSkillUrl);
      check(contentsMatch, "只读提示词与配置 Skill 地址、服务器地址或配对码不符");
      await sleep(2000);
      const after = await countdown(page);
      check(after < seconds && after > 0, "两秒后倒计时未下降");
      await page.getByTestId("agent-copy").click();
      await until("复制成功提示未出现", () => page.getByTestId("agent-copied").isVisible());
      const copied = await page.evaluate(async () => {
        const expected = document.querySelector<HTMLTextAreaElement>('[data-testid="agent-prompt"]')?.value;
        // Windows exposes native CRLF in the clipboard. Preserve every other character, including whitespace.
        const clipboard = await navigator.clipboard.readText();
        if (!expected || clipboard.replace(/\r\n/g, "\n") !== expected) return false;
        await navigator.clipboard.writeText("");
        return true;
      });
      check(copied, "剪贴板内容与完整提示词不一致");
      await codeScreenshot(page, join(dir, "r1-code.png"));
      note(`COUNTDOWN initial_s=${seconds} after_2s=${after} copied_equal=true screenshot_code_and_prompt_masked=true`);
      // Two real GETs while the code is active give a complete polling interval, independent of initial mount.
      await until("未收到两次配对状态轮询", () => polls.length >= codeIssuedPollIndex + 2, performance.now() + 10_000);
      const cycle = polls.slice(codeIssuedPollIndex);
      note("POLL_INTERVALS active_before_pair_ms=" + cycle.slice(1).map((at, i) => (at - cycle[i]!).toFixed(1)).join(","));
    });

    phase = "④";
    await step("④ 独立 Agent 配对并检测页面转换", async () => {
      const agentResult = await agentPair(agent, activeCode);
      token = agentResult.token;
      await until("5 秒内页面未同时显示已配对、成功提示并收起配对码", async () =>
        await isPaired(true) && await page.getByTestId("agent-paired-notice").isVisible() && await hiddenCode(page),
        agentResult.received + 5000);
      const converted = performance.now();
      check(converted - agentResult.received <= 5000, "配对状态转换超过 5 秒");
      check((await status.innerText()).includes("已配对"), "已配对状态文字不符");
      const me = await agent.get(base + "me", { headers: { Authorization: "Bearer " + token } });
      check(me.status() === 200, "配对后独立 Agent 无法鉴权");
      const actor = await me.json();
      check(actor?.via === "Agent" && actor?.account?.handle === account.handle, "独立凭证身份或归属不符");
      check((await agent.storageState()).cookies.length === 0, "身份核验后 Agent Cookie 罐非空");
      await safeShot("paired");
      note(`PAIR_TRANSITION pair_response_elapsed_ms=${(agentResult.received - start).toFixed(1)} ui_observed_elapsed_ms=${(converted - start).toFixed(1)} response_to_ui_ms=${(converted - agentResult.received).toFixed(1)} observation_period_ms=40 via=Agent cookies=0`);
    });

    phase = "⑤";
    await step("⑤ 吊销并验证旧凭证", async () => {
      await page.getByTestId("agent-revoke").click();
      const confirm = page.getByTestId("confirm-ok");
      await until("吊销确认未出现", () => confirm.isVisible());
      check(await page.getByText("吊销后 Agent 立即失去访问权限，需要重新配对", { exact: true }).isVisible(), "吊销二次确认文案不符");
      const clicked = performance.now();
      await confirm.click();
      await until("吊销后 2 秒内未变为未配对", () => isPaired(false), clicked + 2000);
      const unpaired = performance.now();
      check(unpaired - clicked <= 2000, "吊销后页面更新超过 2 秒");
      const me = await agent.get(base + "me", { headers: { Authorization: "Bearer " + token } });
      check(me.status() === 401, "吊销后旧凭证仍能鉴权");
      token = "";
      note(`REVOKED confirm_to_ui_ms=${(unpaired - clicked).toFixed(1)} old_me_http=401`);
    });

    phase = "⑥";
    await step("⑥ 重新发码后刷新", async () => {
      await issue();
      await page.reload();
      await until("刷新后未显示未配对状态", () => isPaired(false));
      check(await hiddenCode(page), "刷新后仍显示旧码或提示词");
      check(await page.evaluate(() => localStorage.length + sessionStorage.length) === 0, "刷新后浏览器存储非空");
      check(!page.url().includes(activeCode), "刷新后的 URL 含配对码");
    });

    phase = "⑦";
    await step("⑦ 页面时钟前移 30 分 01 秒", async () => {
      // Step ⑥ discarded its code on refresh. Issue a fresh code before advancing only this browser's clock.
      await issue();
      await page.clock.fastForward(1_801_000);
      await until("超过三十分钟仍未显示到期提示", () => page.getByTestId("agent-expired").isVisible());
      check((await page.getByTestId("agent-expired").innerText()).includes("配对码已过期，请重新生成"), "配对码过期文案不符");
      check(await hiddenCode(page), "到期后仍显示码或提示词");
      await safeShot("expired");
      note("CLOCK installed_before_navigation=true fast_forward_ms=1801000 server_clock_unchanged=true");
      await page.clock.setSystemTime(new Date());
    });

    phase = "⑧";
    await step("⑧ 已配对时取消替换", async () => {
      await page.reload();
      await until("未恢复正常时间下的未配对状态", () => isPaired(false));
      await issue();
      await agentPair(agent, activeCode);
      await until("未检测到再次配对成功", () => isPaired(true));
      const before = posts;
      check((await page.getByTestId("agent-generate").innerText()).includes("重新配对"), "已配对时未显示替换入口");
      await page.getByTestId("agent-generate").click();
      await until("替换配对未出现确认和取消", async () =>
        await page.getByTestId("confirm-ok").isVisible() && await page.getByTestId("confirm-cancel").isVisible());
      await page.getByTestId("confirm-cancel").click();
      await until("取消后替换确认仍显示", async () => !await page.getByTestId("confirm-ok").isVisible());
      await sleep(3100);
      check(posts === before && await isPaired(true) && await hiddenCode(page), "取消替换后发出了新请求或状态改变");
      note(`CANCEL pairing_code_post_delta=${posts - before} observed_ms=3100`);
    });

    phase = "附加";
    await step("附加 状态读取失败与重试", async () => {
      await page.goto(origin + "/");
      const link = page.getByTestId("hud-my-agent");
      await until("缺少已登录 HUD 入口", () => link.isVisible());
      const network = await context.newCDPSession(page);
      try {
        await network.send("Network.enable");
        // A browser transport failure on just the status endpoint keeps the real /me session available.
        await network.send("Network.setBlockedURLs", { urls: [origin + base + "agent"] });
        await link.click();
        await until("状态请求失败时未显示错误与重试", async () =>
          await page.getByTestId("agent-error").isVisible() && await page.getByTestId("agent-retry").isVisible());
        await network.send("Network.setBlockedURLs", { urls: [] });
        const [retried] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname === base + "agent" && r.request().method() === "GET"),
          page.getByTestId("agent-retry").click(),
        ]);
        check(retried.status() === 200, "恢复网络后的重试未返回 200");
        await until("重试后未恢复已配对状态", () => isPaired(true));
      } finally { await network.detach(); }
      check(generated.every(code => !consoleMessages.some(line => line.includes(code)) && !visited.some(url => url.includes(code))),
        "配对码出现在页面控制台或导航 URL 中");
      note("TESTIDS verified_page_markers=15 verified_hud_link=1 console_and_navigation_checked=true");
    });
  } finally {
    token = ""; activeCode = ""; generated.length = 0; consoleMessages.length = 0; visited.length = 0;
    try { await page.close().catch(() => {}); } finally { await agent.dispose(); }
  }
});
