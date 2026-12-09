import { chromium, expect, test, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  ActorSchema, CircleSchema, CommandErrorSchema, SelfStatusSchema, WorldInfoSchema, type TabRole,
} from "../src/infrastructure/contract";
import {
  getApiV1AgentGate200Response, postApiV1IdentityAgentPair200Response, postApiV1AgentAct200Response,
} from "../src/generated/validators";
import { parseTerrainGrid, terrainAt, walkableTerrain } from "../src/shared/map/tiledMap";

const viewport = { width: 1440, height: 900 };
const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
test.use({
  browserName: "chromium", viewport, actionTimeout: 7000, trace: "off", video: "off", screenshot: "off",
  launchOptions: { channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded },
});

const startTile = { x: 61, y: 32 };
const targetTile = { x: 66, y: 32 };
const csrf = { "X-AHC-CSRF": "1" };
const awayChat = "角色由 Agent 托管且不在世界中；切回人类即可发言";
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const tileText = ({ x, y }: { x: number; y: number }) => "(" + x + ", " + y + ")";

class CheckFailure extends Error {}
function check(ok: unknown, description: string): asserts ok {
  if (!ok) throw new CheckFailure(description);
}

async function until(description: string, predicate: () => Promise<boolean>, deadline = performance.now() + 7000) {
  do {
    const match = await predicate();
    const observedAt = performance.now();
    if (match && observedAt <= deadline) return observedAt;
    if (observedAt >= deadline) break;
    await sleep(Math.min(35, deadline - observedAt));
  } while (performance.now() <= deadline);
  throw new CheckFailure(description);
}

function observeWorld(page: Page) {
  const wire = { roles: [] as TabRole[], steps: 0, takeovers: 0, teleports: 0 };
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/world/teleport") wire.teleports++;
  });
  page.on("websocket", socket => {
    if (new URL(socket.url()).pathname !== "/ws") return;
    socket.on("framesent", frame => {
      if (typeof frame.payload !== "string") return;
      const { kind } = JSON.parse(frame.payload);
      if (kind === "Walk") wire.steps++;
      if (kind === "TakeOver") wire.takeovers++;
    });
    socket.on("framereceived", frame => {
      if (typeof frame.payload !== "string") return;
      const { kind, role } = JSON.parse(frame.payload);
      if (kind === "Welcome" || kind === "RoleChanged") wire.roles.push(role);
    });
  });
  return wire;
}

async function openMapAt(page: Page, tile: { x: number; y: number }) {
  await page.getByTestId("minimap-open").click();
  const map = page.getByTestId("big-map");
  await expect(map).toBeVisible();
  await expect(map.getByTestId("big-map-canvas")).toBeVisible();
  await map.getByTestId("coord-x").fill(String(tile.x));
  await map.getByTestId("coord-y").fill(String(tile.y));
  await map.getByRole("button", { name: "定位", exact: true }).click();
  await expect(map.getByTestId("selected-label")).toContainText(tileText(tile));
  return map;
}

async function hasAgentBadgeAndHp(page: Page) {
  return page.getByTestId("world-canvas").evaluate(element => {
    const canvas = element as HTMLCanvasElement;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const tile = Math.min(canvas.width / 25, canvas.height / 15);
    const cx = canvas.width / 2, cy = canvas.height / 2;
    const band = (above: number, below: number, hex: number) => {
      const pixels = ctx.getImageData(Math.floor(cx - tile / 2), Math.floor(cy - above * tile),
        Math.ceil(tile), Math.ceil((above - below) * tile)).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === (hex >> 16) && pixels[i + 1] === ((hex >> 8) & 255) && pixels[i + 2] === (hex & 255)) return true;
      }
      return false;
    };
    return band(1.6, 0.9, 0xc964cf) && band(0.9, 0.45, 0xe8604c);
  });
}

test("A4 人类托管、Monitor 闸门、镜头跟随与恢复 Pilot", async ({ browser, page, playwright, baseURL }, info) => {
  test.setTimeout(120_000);
  check(baseURL, "缺少真实 Vite baseURL");
  const origin = new URL(baseURL).origin;
  const dir = process.env.AHC_E2E_EVIDENCE_DIR ?? info.outputPath("delegation");
  const round = process.env.AHC_E2E_EVIDENCE_ROUND ?? "r1";
  check(/^r[1-9]\d*$/.test(round), "AHC_E2E_EVIDENCE_ROUND 须为 r1、r2 等");
  mkdirSync(dir, { recursive: true });
  const output = (name: string) => join(dir, round + "-" + name);
  const stepsFile = output("delegation-steps.txt");
  const positionFile = output("position-time.txt");
  writeFileSync(stepsFile, "040 A4 | real Vite HTTP + WebSocket | one human browser context H + one cookie-free Agent API request context T\n");
  const start = performance.now();
  const note = (message: string) => appendFileSync(stepsFile,
    new Date().toISOString() + " elapsed_ms=" + (performance.now() - start).toFixed(1) + " " + message + "\n");
  function step(name: string, run: () => Promise<void>) {
    return test.step(name, async () => {
      note("BEGIN " + name);
      try {
        await run();
        note("PASS " + name);
      } catch (error) {
        // Browser and HTTP errors can contain form values, pairing codes or authorization headers.
        const reason = error instanceof CheckFailure ? error.message : "浏览器或 HTTP 操作失败，详见本阶段的非敏感断言";
        note("FAIL " + name + " " + reason);
        throw new Error(name + "：" + reason);
      }
    });
  }

  const context = page.context();
  const agent = await playwright.request.newContext({ baseURL: origin, storageState: { cookies: [], origins: [] } });
  const wire = observeWorld(page);
  const coords = page.getByTestId("minimap-coords");
  const mode = page.getByTestId("mode-label");
  const hpImmune = page.getByTestId("hp-immune");
  const banner = page.getByTestId("gate-banner");
  const away = page.getByTestId("monitor-away");
  const toggle = page.getByTestId("delegation-toggle");
  const chat = page.getByTestId("chat-toggle");
  const chatInput = page.getByTestId("chat-input");
  const chatReadonly = page.getByTestId("chat-readonly");
  const selfAvatar = page.locator('[data-testid="visible-avatar"][data-self="true"]');
  const online = page.getByTestId("connection-state");
  const handle = "delegate_" + randomBytes(4).toString("hex");
  const password = randomUUID();
  const secrets: string[] = [password];
  let accountId = "";
  let token = "";
  let lastAgentRequestAt = 0;
  let agentRequests = 0;

  async function agentRequest(method: "GET" | "POST", path: string, data?: unknown) {
    check((await agent.storageState()).cookies.length === 0, "T 请求前的 Cookie 罐非空");
    const sent = performance.now();
    agentRequests++;
    const response = await agent.fetch("/api/v1/" + path, {
      method, data, headers: { ...csrf, ...(token ? { Authorization: "Bearer " + token } : {}) }, maxRedirects: 0,
    });
    lastAgentRequestAt = performance.now();
    check((await agent.storageState()).cookies.length === 0, "T 请求后的 Cookie 罐非空");
    note("T " + method + " " + path + " HTTP=" + response.status() + " cookies=0 elapsed_ms=" + (lastAgentRequestAt - sent).toFixed(1));
    return response;
  }

  async function shot(name: string) {
    check(new URL(page.url()).pathname === "/", "截图现场不是世界页");
    check(await page.evaluate(values => values.every(value => !document.body.textContent?.includes(value) &&
      !Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea"))
        .some(field => field.value.includes(value))), secrets), "截图现场仍有凭证字段");
    await page.screenshot({ path: output(name + ".png") });
  }

  async function readCoords() {
    const text = (await coords.textContent())?.trim() ?? "";
    check(/^\(\d+, \d+\)$/.test(text), "小地图未显示有效格坐标");
    return text;
  }

  async function holdD() {
    const before = await readCoords();
    const start = performance.now();
    await page.keyboard.down("d");
    try {
      await sleep(1000);
    } finally {
      await page.keyboard.up("d");
    }
    const after = await readCoords();
    note("D " + before + " → " + after + " elapsed_ms=" + (performance.now() - start).toFixed(1));
    return { before, after };
  }

  async function switchTo(delegation: "Agent" | "Human") {
    await expect(toggle).toHaveText(delegation === "Agent" ? "交给 Agent" : "切回人类");
    const clicked = performance.now();
    await toggle.click();
    const description = delegation === "Agent" ? "点击后 1 秒内 HUD 未切换到 Agent"
      : "点击后 1 秒内未同时恢复人类 HUD、移除横幅和显示 HP 免疫";
    const seen = await until(description, async () => {
      if (await mode.getAttribute("data-delegation") !== delegation) return false;
      return delegation === "Agent" || (await banner.count() === 0 && await hpImmune.isVisible());
    }, clicked + 1000);
    note("HUD delegation=" + delegation + " click_to_ui_ms=" + (seen - clicked).toFixed(1));
  }

  try {
    await step("① 注册为人类、使用 D 行走并确认实地图路线", async () => {
      const cdp = await browser.newBrowserCDPSession();
      try {
        const { arguments: [exe, ...args] } = await cdp.send("Browser.getBrowserCommandLine");
        check(exe && realpathSync(exe) === realpathSync(chromium.executablePath()), "未使用 Playwright 配套完整 Chromium");
        check(args.includes("--headless") || args.includes("--headless=new"), "未使用原生无头模式");
        check(excluded.every(flag => !args.some(arg => arg.split("=")[0] === flag)), "Chromium 保留后台反节流参数");
        check(page.viewportSize()?.width === viewport.width && page.viewportSize()?.height === viewport.height, "视口不是 1440×900");
        note("BROWSER exe=" + basename(exe) + " version=" + browser.version() + " headless=true excluded_flags_absent=true viewport=1440x900");
      } finally {
        await cdp.detach();
      }
      await page.goto("/register");
      await page.getByTestId("auth-email").fill(handle + "@example.invalid");
      await page.getByTestId("auth-handle").fill(handle);
      await page.getByTestId("auth-password").fill(password);
      await page.getByTestId("auth-submit").click();
      await expect(online).toHaveText("已连接");
      await expect(mode).toHaveAttribute("data-delegation", "Human");
      await expect(hpImmune).toBeVisible();
      await expect(banner).toHaveCount(0);
      await expect(page.getByTestId("world-canvas")).toBeVisible();
      await until("初次进入世界未收到 Pilot Welcome", async () => wire.roles.at(-1) === "Pilot");
      const steps = wire.steps;
      const { before, after } = await holdD();
      check(before !== after && wire.steps > steps, "人类托管时 D 未改变坐标或发出 Step");
      await shot("human");

      const me = await context.request.get("/api/v1/identity/me");
      const actor = ActorSchema.safeParse(await me.json());
      check(me.status() === 200 && actor.success && actor.data.via === "Human", "H 的 Cookie 未解析为人类");
      accountId = actor.data.account.id;

      const rawMap = readFileSync(new URL("../../assets/map/m0-auditorium.tmj", import.meta.url), "utf8");
      const bundled = parseTerrainGrid(rawMap);
      const world = await context.request.get("/api/v1/world/info");
      const worldInfo = WorldInfoSchema.safeParse(await world.json());
      check(world.status() === 200 && worldInfo.success && bundled.kind === "ok" &&
        worldInfo.data.map.version === bundled.grid.version, "未核对服务端与本地实地图版本");
      const route = [];
      for (let x = startTile.x; x <= targetTile.x; x++) {
        const terrain = terrainAt(bundled.grid, { x, y: startTile.y });
        check(terrain !== null && walkableTerrain[terrain], "D-027 穿越起点或东侧路线不可行走");
        route.push(tileText({ x, y: startTile.y }) + "=" + terrain);
      }
      note("D-027 map=" + bundled.grid.version + " walkable=" + route.join(" "));
      await openMapAt(page, startTile);
      const confirm = page.getByTestId("teleport-confirm");
      await expect(confirm).toBeEnabled();
      const [teleported] = await Promise.all([
        page.waitForResponse(response => response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/v1/world/teleport"),
        confirm.click(),
      ]);
      const arrived = SelfStatusSchema.safeParse(await teleported.json());
      check(teleported.status() === 200 && arrived.success && arrived.data.avatar.accountId === accountId &&
        arrived.data.avatar.tile.x === startTile.x && arrived.data.avatar.tile.y === startTile.y,
      "人类穿越未返回 (61, 32)");
      await expect(page.getByTestId("big-map")).toHaveCount(0);
      await expect(coords).toHaveText(tileText(startTile));
      note("H POST world/teleport HTTP=200 server_pos=(61, 32) minimap=(61, 32)");
    });

    await step("② 页面生成配对码、无 Cookie 的 T 配对并打开真实圈聊", async () => {
      await page.getByTestId("hud-my-agent").click();
      await expect(page.getByTestId("agent-page")).toBeVisible();
      await page.getByTestId("agent-generate").click();
      const codeEl = page.getByTestId("agent-code");
      await until("页面未生成配对码", () => codeEl.isVisible());
      const code = (await codeEl.textContent())?.trim() ?? "";
      check(/^[A-Z2-9]{8}$/.test(code), "配对码格式无效");
      secrets.push(code);
      const paired = await agentRequest("POST", "identity/agent/pair", { code });
      const credential = postApiV1IdentityAgentPair200Response.safeParse(await paired.json());
      check(paired.status() === 200 && credential.success && credential.data.token.length > 0, "真实配对未返回凭证");
      token = credential.data.token;
      secrets.push(token);
      await page.getByRole("link", { name: /返回世界/ }).click();
      await expect(online).toHaveText("已连接");
      await expect(coords).toHaveText(tileText(startTile));
      await expect(toggle).toBeEnabled();
      await page.getByTestId("circle-draw").click();
      await page.getByTestId("circle-name-input").fill("托管验收圈");
      const [created] = await Promise.all([
        page.waitForResponse(response => response.request().method() === "POST" &&
          new URL(response.url()).pathname === "/api/v1/social/circle/create"),
        page.getByTestId("circle-draw-confirm").click(),
      ]);
      const circle = CircleSchema.safeParse(await created.json());
      check(created.status() === 200 && circle.success && circle.data.creator === accountId, "H 未能建立真实圈聊");
      await expect(page.getByTestId("circle-draw-dialog")).toHaveCount(0);
      if (await chat.getAttribute("aria-expanded") !== "true") await chat.click();
      const conversation = page.locator('[data-testid="conversation-item"][data-channel="InCircle"]')
        .filter({ hasText: "托管验收圈" });
      await expect(conversation).toHaveAttribute("data-conversation", circle.data.conversation);
      await conversation.click();
      await expect(page.getByTestId("chat-back")).toBeVisible();
      await expect(page.getByTestId("chat-dock").getByText(circle.data.name, { exact: true })).toBeVisible();
      await expect(chatInput).toBeEnabled();
      note("H 创建真实圈聊并打开会话；T 只调用配对，尚无 Bearer 活动");
    });

    let monitorWire = { steps: 0, takeovers: 0, teleports: 0 };
    await step("③ 托管后 Monitor 保持连接、离线提示、键盘和穿越禁用、聊天只读", async () => {
      monitorWire = { steps: wire.steps, takeovers: wire.takeovers, teleports: wire.teleports };
      await switchTo("Agent");
      await until("未收到 RoleChanged Monitor", async () => wire.roles.at(-1) === "Monitor");
      await expect(online).toHaveText("已连接");
      await expect(page.getByTestId("occupied-notice")).toHaveCount(0);
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute("data-blockers", /(?:^|,)AgentOffline(?:,|$)/);
      await expect(banner.getByTestId("gate-banner-line")).toHaveText(
        "Agent 未连接：超过 60 秒没有收到它的请求。让它运行 ahc wait-gate 或任意命令即可恢复。");
      await expect(banner.getByTestId("gate-banner-pair-link")).toBeVisible();
      await expect(banner.getByTestId("gate-banner-pair-link")).toHaveAttribute("href", "/me/agent");
      await expect(away).toBeVisible();
      await expect(selfAvatar).toHaveCount(0);
      const { before, after } = await holdD();
      check(before === tileText(startTile) && after === before && wire.steps === monitorWire.steps, "Monitor 的 D 改变坐标或发出了 Step");
      // M6.2：托管时人类仍可搭话、画圈（与 Agent 各自独立）；这里 Agent 不在世界中，所以两个按钮暂不可用并说明原因。
      // 穿越会移动身体，托管时仍只归 Agent。
      for (const action of [page.getByTestId("acquaint-button"), page.getByTestId("circle-draw")]) {
        await expect(action).toBeDisabled();
        await expect(action).toHaveAttribute("title", /Agent 不在世界中/);
      }
      const teleportSlot = page.getByTestId("action-bar").getByRole("button", { name: /^穿越/ });
      await expect(teleportSlot).toBeDisabled();
      await expect(teleportSlot).toHaveAttribute("title", /^角色由 Agent 托管/);
      await expect(page.getByTestId("takeover")).toBeVisible();
      const map = await openMapAt(page, targetTile);
      await expect(map.getByTestId("teleport-confirm")).toBeDisabled();
      await expect(map.getByTestId("teleport-confirm")).toHaveAttribute("title", "角色由 Agent 托管");
      await page.keyboard.press("Escape");
      await expect(map).toHaveCount(0);
      await chat.click();
      await expect(chat).toHaveAttribute("aria-expanded", "false");
      await chat.click();
      await expect(chat).toHaveAttribute("aria-expanded", "true");
      await expect(chatInput).toBeDisabled();
      await expect(chatReadonly).toHaveText(awayChat);
      await shot("monitor-offline");
      note("role=Monitor connected=true occupied=false Step_delta=0 teleport_confirm=disabled chat=readonly");
    });

    await step("④ T 首次 Bearer 请求打开闸门、Agent 本人和 HP 出现", async () => {
      const sent = performance.now();
      const result = await agentRequest("GET", "agent/gate");
      const noBanner = await until("调用 agent/gate 后 2 秒内横幅仍存在", async () => await banner.count() === 0, sent + 2000);
      const gate = getApiV1AgentGate200Response.safeParse(await result.json());
      check(result.status() === 200 && gate.success && gate.data.blockers.length === 0 &&
        gate.data.presence.delegation === "Agent" && gate.data.presence.worldPages === 1,
      "首次 Agent 请求未打开该账户闸门");
      await expect(selfAvatar).toHaveAttribute("data-account", accountId);
      await expect(selfAvatar).toHaveAttribute("data-controller", "Agent");
      await expect(selfAvatar).toHaveAttribute("data-hp", "100");
      await expect(page.getByTestId("hp-bar")).toBeVisible();
      await expect(page.getByTestId("hp-value")).toHaveText("100/100");
      await expect(hpImmune).toHaveCount(0);
      await expect(away).toHaveCount(0);
      await expect(coords).toHaveText(tileText(startTile));
      await expect(chatInput).toBeEnabled();
      await expect(chatReadonly).toHaveCount(0);
      await until("本人头顶未同时绘制 Agent 紫色身份点与红色血条", () => hasAgentBadgeAndHp(page));
      await shot("agent-in-world");
      note("gate_to_banner_absent_ms=" + (noBanner - sent).toFixed(1) + " Agent_hp=100/100 agent_badge_and_hp=visible chat=writable");
    });

    await step("⑤ T 请求真实行走，记录小地图坐标并核对 arriveAt", async () => {
      const display = await coords.evaluateHandle(element => {
        const read = () => ({ time: Date.now(), tile: element.textContent?.trim() ?? "" });
        const changes = [read()];
        const observer = new MutationObserver(() => {
          const sample = read();
          if (sample.tile !== changes.at(-1)?.tile) changes.push(sample);
        });
        observer.observe(element, { childList: true, characterData: true, subtree: true });
        return { read, changes, stop: () => observer.disconnect() };
      });
      try {
        const before = await display.evaluate(view => view.read());
        check(before.tile === tileText(startTile), "move-to 前镜头不在穿越起始格");
        const sentUtc = Date.now();
        const move = await agentRequest("POST", "agent/act", { action: { kind: "Body", mode: { kind: "GoTo", target: targetTile } } });
        const receivedUtc = Date.now();
        const result = postApiV1AgentAct200Response.safeParse(await move.json());
        check(move.status() === 200 && result.success && result.data.me.body.kind === "GoTo" &&
          result.data.me.body.target.x === targetTile.x && result.data.me.body.target.y === targetTile.y, "Agent 没有接受身体移动目标");
        const steps = targetTile.x - startTile.x;
        const arriveAt = sentUtc + steps * 250;
        writeFileSync(positionFile, [
          "040 A4 ⑤ | Browser minimap-coords text mutations, UTC wall clock in browser and test host",
          "start=" + tileText(startTile) + " target=" + tileText(targetTile) + " steps=" + steps,
          "request_utc=" + new Date(sentUtc).toISOString() + " response_utc=" + new Date(receivedUtc).toISOString(),
          "expected_arrival_utc=" + new Date(arriveAt).toISOString(),
          "observed_utc\tdelta_from_arriveAt_ms\tminimap_coords\tobservation",
        ].join("\n") + "\n");
        const end = performance.now() + arriveAt + 1000 - Date.now();
        let walkingTile = "";
        await until("未观察到行走中的第一个中间格", async () => {
          walkingTile = await display.evaluate(view => view.read().tile);
          return walkingTile !== before.tile && walkingTile !== tileText(targetTile);
        }, end);
        await shot("walking");
        note("walking_screenshot_started_at=" + walkingTile);
        let atOrAfter = before;
        await until("arriveAt 后 1 秒内，小地图坐标未显示目标格", async () => {
          atOrAfter = await display.evaluate(view => view.read());
          return atOrAfter.time >= arriveAt && atOrAfter.time <= arriveAt + 1000 && atOrAfter.tile === tileText(targetTile);
        }, end);
        const samples = await display.evaluate(view => view.changes);
        const route = Array.from({ length: steps + 1 }, (_, offset) => tileText({ x: startTile.x + offset, y: startTile.y }));
        const indices = samples.map(sample => route.indexOf(sample.tile));
        const intermediate = new Set(indices.filter(index => index > 0 && index < route.length - 1));
        const firstTarget = samples.find(sample => sample.tile === tileText(targetTile));
        const writeSample = (sample: typeof before, kind: string) => appendFileSync(positionFile,
          [new Date(sample.time).toISOString(), sample.time - arriveAt, sample.tile, kind].join("\t") + "\n");
        for (const sample of samples) {
          check(/^\(\d+, \d+\)$/.test(sample.tile), "移动过程中小地图坐标无效");
          writeSample(sample, sample === samples[0] ? "start" : "coordinate_change");
        }
        writeSample(atOrAfter, "verified_at_or_after_arriveAt");
        check(indices.every((index, position) => index >= 0 && (position === 0 || index > indices[position - 1]!)),
          "小地图坐标未沿核对过的路径单调向东");
        check(intermediate.size >= 3, "镜头跟随时未读到至少三个不同的中间坐标");
        check(firstTarget && firstTarget.time <= arriveAt + 1000, "小地图首次显示目标格晚于 arriveAt + 1000ms");
        appendFileSync(positionFile, "distinct_intermediate_tiles=" + intermediate.size +
          " first_target_delta_ms=" + (firstTarget.time - arriveAt) + " deadline_ms=1000\n");
        note("arriveAt=" + new Date(arriveAt).toISOString() + " distinct_intermediate_tiles=" + intermediate.size +
          " first_target_delta_ms=" + (firstTarget.time - arriveAt) + " verified_target_delta_ms=" + (atOrAfter.time - arriveAt));
      } finally {
        await display.evaluate(view => view.stop());
        await display.dispose();
      }
    });

    await step("⑥ T 静默 65 秒，闸门关闭且 Agent 离场", async () => {
      const lastResponse = lastAgentRequestAt;
      const requestCount = agentRequests;
      check(requestCount === 3, "T 闲置前请求次数不符");
      const offline = await until("T 静默后 65 秒内未再次出现 AgentOffline",
        async () => (await banner.getAttribute("data-blockers", { timeout: 100 }).catch(() => null) ?? "").split(",").includes("AgentOffline"),
        lastResponse + 65_000);
      await sleep(Math.max(0, lastResponse + 65_000 - performance.now()));
      check(lastAgentRequestAt === lastResponse && agentRequests === requestCount, "静默期间 T 发出了请求");
      await expect(banner).toBeVisible();
      await expect(banner).toHaveAttribute("data-blockers", /(?:^|,)AgentOffline(?:,|$)/);
      await expect(selfAvatar).toHaveCount(0);
      await expect(away).toBeVisible();
      await expect(online).toHaveText("已连接");
      await expect(page.getByTestId("occupied-notice")).toHaveCount(0);
      await expect(chatReadonly).toHaveText(awayChat);
      check(wire.steps === monitorWire.steps && wire.takeovers === monitorWire.takeovers && wire.teleports === monitorWire.teleports,
        "Monitor 页发送了 Step、TakeOver 或 world/teleport");
      note("AgentOffline_elapsed_ms=" + (offline - lastResponse).toFixed(1) +
        " T_silence_ms=" + (performance.now() - lastResponse).toFixed(1) + " Step_delta=0 TakeOver_delta=0 teleport_delta=0");
    });

    await step("⑦ 切回人类、Pilot 恢复，原凭证保持身份但受 HumanControl 闸门拦截", async () => {
      await switchTo("Human");
      await until("切回人类后未收到 RoleChanged Pilot", async () => wire.roles.at(-1) === "Pilot");
      await expect(banner).toHaveCount(0);
      await expect(hpImmune).toBeVisible();
      await expect(page.getByTestId("hp-bar")).toHaveCount(0);
      await expect(away).toHaveCount(0);
      await expect(selfAvatar).toHaveAttribute("data-controller", "Human");
      await expect(selfAvatar).toHaveAttribute("data-account", accountId);
      const steps = wire.steps;
      const { before, after } = await holdD();
      check(before !== after && wire.steps > steps, "切回人类后 D 未改变坐标或发出 Step");
      await shot("back-to-human");
      const identity = await agentRequest("GET", "identity/me");
      const actor = ActorSchema.safeParse(await identity.json());
      check(identity.status() === 200 && actor.success && actor.data.via === "Agent" &&
        actor.data.account.id === accountId && actor.data.account.handle === handle, "切回人类后 T 身份或账户不符");
      const directory = await agentRequest("GET", "profile/directory");
      const failure = CommandErrorSchema.safeParse(await directory.json());
      check(directory.status() === 423 && failure.success && failure.data.kind === "Paused" &&
        failure.data.blockers.length === 1 && failure.data.blockers[0] === "HumanControl", "目录请求未被 HumanControl 闸门阻止");
      note("role=Pilot agent_identity=200 directory=423 blockers=HumanControl");
    });
  } finally {
    await agent.dispose();
  }
});
