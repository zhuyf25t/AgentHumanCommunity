import { expect, test, type BrowserContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ActorSchema, PairingCodeIssuedSchema, ServerFrameSchema, type ServerFrame } from "../src/infrastructure/contract";
import {
  getApiV1AgentGate200Response, getApiV1AgentLook200Response, getApiV1AgentLookDefaultResponse,
  postApiV1IdentityAgentPair200Response,
} from "../src/generated/validators";

const csrf = { "X-AHC-CSRF": "1" };
const api = "/api/v1/";
const graceMs = 90_000;
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

test.use({
  browserName: "chromium",
  launchOptions: {
    ignoreDefaultArgs: [
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
    ],
  },
  trace: "off",
});

async function register(context: BrowserContext) {
  const handle = "home059_" + randomBytes(5).toString("hex");
  const response = await context.request.post(api + "identity/register", {
    headers: csrf,
    data: { handle, email: handle + "@example.invalid", password: randomUUID() },
  });
  expect(response.status(), "注册测试账号").toBe(200);
  return ActorSchema.parse(await response.json()).account.id;
}

type Received = { at: number; frame: ServerFrame };

async function connect(context: BrowserContext, label: string, path: "/ws" | "/ws?view=home", note: (line: string) => void) {
  const page = await context.newPage();
  // Start on a same-origin, read-only endpoint so the probe owns the only socket in this page.
  const bootstrap = await page.goto(api + "world/info");
  expect(bootstrap?.status(), "WebSocket 连接使用真实后端所在的源").toBe(200);
  const received: Received[] = [];
  const roles: string[] = [];
  const invalid: string[] = [];
  let closed = false;
  page.on("websocket", socket => {
    const url = new URL(socket.url());
    expect(url.pathname + url.search, label).toBe(path);
    socket.on("close", () => { closed = true; });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      try {
        const frame = ServerFrameSchema.parse(JSON.parse(payload));
        received.push({ at: Date.now(), frame });
        if (frame.kind === "Welcome" || frame.kind === "RoleChanged") {
          roles.push(frame.role);
          note(`${label} ${path} ${frame.kind} role=${frame.role}`);
        }
      } catch {
        invalid.push(label);
      }
    });
  });
  const handle = await page.evaluateHandle(urlPath => {
    const url = new URL(urlPath, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    return new WebSocket(url);
  }, path);
  async function see(predicate: (frame: ServerFrame) => boolean, from = 0, timeout = 8_000) {
    const find = () => received.slice(from).find(item => predicate(item.frame));
    await expect.poll(() => Boolean(find()), { timeout, message: `${label} 收到预期的服务端帧` }).toBe(true);
    return find()!;
  }
  const welcome = await see(frame => frame.kind === "Welcome");
  if (welcome.frame.kind !== "Welcome") throw new Error(`${label} 缺少 Welcome`);
  return {
    page, received, roles, invalid, welcome: welcome.frame,
    closed: () => closed,
    takeOver: async () => {
      await handle.evaluate(socket => socket.send(JSON.stringify({ kind: "TakeOver" })));
      note(`${label} ${path} sent TakeOver`);
    },
    see,
  };
}

test("059 A4 打开产品主页建立 Monitor 连接，进入世界后释放主页连接", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await register(context);
    const page = await context.newPage();
    const welcomes: { path: string; role: string; pages: number }[] = [];
    let homeClosed = false;
    page.on("websocket", socket => {
      const url = new URL(socket.url());
      if (url.pathname !== "/ws") return;
      const path = url.pathname + url.search;
      socket.on("close", () => { if (path === "/ws?view=home") homeClosed = true; });
      socket.on("framereceived", ({ payload }) => {
        if (typeof payload !== "string") return;
        const frame = ServerFrameSchema.parse(JSON.parse(payload));
        if (frame.kind === "Welcome") welcomes.push({ path, role: frame.role, pages: frame.gate.presence.worldPages });
      });
    });
    await page.goto("/home");
    await expect(page.getByTestId("home-page")).toBeVisible();
    await expect.poll(() => welcomes, { timeout: 15_000 }).toContainEqual({ path: "/ws?view=home", role: "Monitor", pages: 1 });
    // r16：托管期间主页导航底部显示托管状态；这里没有配对 Agent，应提示「还没上线」；收回后消失。
    // （Agent 在线时显示位置与 HP，由 scripts/lab/v8-home-agent.mjs 实测。）
    const delegate = async (delegation: "Human" | "Agent") =>
      expect((await context.request.post(api + "world/delegation", { headers: csrf, data: { delegation } })).status()).toBe(200);
    await expect(page.getByTestId("hub-agent-live")).toHaveCount(0);
    await delegate("Agent");
    await expect(page.getByTestId("hub-agent-live")).toHaveAttribute("data-state", "offline");
    await expect(page.getByTestId("hub-agent-live")).toContainText("还没上线");
    await delegate("Human");
    await expect(page.getByTestId("hub-agent-live")).toHaveCount(0);
    await page.getByTestId("home-enter-world").click();
    await expect.poll(() => homeClosed).toBe(true);
    await expect.poll(() => welcomes.some(w => w.path === "/ws" && w.role === "Pilot")).toBe(true);
    await expect.poll(async () => {
      const gate = await context.request.post(api + "world/delegation", { headers: csrf, data: { delegation: "Human" } });
      return getApiV1AgentGate200Response.parse(await gate.json()).presence.worldPages;
    }).toBe(1);
    console.log("059 A4 product /home: Welcome Monitor, worldPages=1; clicked 进入世界: home closed, Welcome Pilot, worldPages=1");
  } finally {
    await context.close();
  }
});

test("059 A4 主页维持闸门、世界页接管、最后主页关闭后真实 90 秒离场", async ({ browser, playwright, baseURL }, info) => {
  test.setTimeout(130_000);
  const origin = process.env.AHC_059_A4_ORIGIN ?? baseURL;
  expect(origin, "真实 HTTP 与 WebSocket 的同源地址").toBeTruthy();
  const owner = await browser.newContext({ baseURL: origin });
  const viewer = await browser.newContext({ baseURL: origin });
  const agent = await playwright.request.newContext({ baseURL: origin });
  const evidenceDir = process.env.AHC_E2E_EVIDENCE_DIR;
  const evidenceName = "r1-a4-home-presence.txt";
  const evidence = evidenceDir ? join(evidenceDir, evidenceName) : info.outputPath(evidenceName);
  const lines = [`059 A4 | Chromium ${browser.version()} | origin=${origin}`];
  const note = (line: string) => lines.push(`${new Date().toISOString()} ${line}`);

  try {
    const subjectId = await register(owner);
    await register(viewer);
    const issued = await owner.request.post(api + "identity/pairing-code", { headers: csrf });
    expect(issued.status(), "人类签发配对码").toBe(200);
    const pairing = PairingCodeIssuedSchema.safeParse(await issued.json());
    if (!pairing.success) throw new Error("配对码响应不符合契约");
    const paired = await agent.post(api + "identity/agent/pair", { headers: csrf, data: { code: pairing.data.code } })
      .catch(() => { throw new Error("Agent 配对请求失败"); });
    expect(paired.status(), "独立请求上下文换取 Agent 凭证").toBe(200);
    const credential = postApiV1IdentityAgentPair200Response.safeParse(await paired.json());
    if (!credential.success) throw new Error("Agent 配对响应不符合契约");
    expect((await agent.storageState()).cookies).toHaveLength(0);
    const agentGet = (path: "gate" | "look") => agent.get(api + "agent/" + path, {
      headers: { Authorization: "Bearer " + credential.data.token }, timeout: 5_000,
    }).catch(() => { throw new Error(`GET agent/${path} 请求失败`); });
    const readGate = async () => {
      const response = await agentGet("gate");
      expect(response.status(), "Agent gate HTTP").toBe(200);
      return getApiV1AgentGate200Response.parse(await response.json());
    };
    const setDelegation = async (delegation: "Human" | "Agent") => {
      const response = await owner.request.post(api + "world/delegation", { headers: csrf, data: { delegation } });
      expect(response.status(), `切换托管为 ${delegation}`).toBe(200);
    };
    const lookOpen = async () => {
      const response = await agentGet("look");
      expect(response.status(), "闸门开放时 Agent 可实际观察").toBe(200);
      getApiV1AgentLook200Response.parse(await response.json());
      return Date.now();
    };
    const seeSubject = (frame: ServerFrame) => frame.kind === "Roster"
      && frame.avatars.some(avatar => avatar.accountId === subjectId && avatar.controller.kind === "Agent");

    const observer = await connect(viewer, "observer", "/ws", note);
    expect(observer.welcome.role).toBe("Pilot");
    await setDelegation("Agent");
    const absent = await readGate();
    expect(absent.presence.worldPages).toBe(0);
    expect(absent.blockers).toEqual(["NoWorldPage"]);
    note("连接前 subject worldPages=0 blockers=NoWorldPage");

    const home = await connect(owner, "home", "/ws?view=home", note);
    expect(home.welcome.role).toBe("Monitor");
    expect(home.welcome.info.rules.presenceGraceSec).toBe(graceMs / 1000);
    expect(home.welcome.gate.presence).toMatchObject({ delegation: "Agent", worldPages: 1 });
    expect(home.welcome.gate.presence.browserGraceUntil).toBeUndefined();
    expect(home.welcome.gate.blockers).toEqual([]);
    const open = await readGate();
    expect(open.presence.worldPages).toBe(1);
    expect(open.blockers).toEqual([]);
    await lookOpen();
    await observer.see(seeSubject);
    note("仅主页连接 subject worldPages=1 blockers=[] look=200 observer=Agent");

    await test.step("主页在 Human 托管下保持 Monitor，只有世界页可以接管和晋升", async () => {
      await setDelegation("Human");
      await home.see(frame => frame.kind === "GateChanged" && frame.gate.presence.delegation === "Human");
      const otherHome = await connect(owner, "home-2", "/ws?view=home", note);
      expect(otherHome.welcome.role).toBe("Monitor");
      const beforeOtherHomeClose = home.received.length;
      await otherHome.page.close();
      await home.see(frame => frame.kind === "GateChanged" && frame.gate.presence.worldPages === 1, beforeOtherHomeClose);
      expect(otherHome.roles).toEqual(["Monitor"]);
      await home.takeOver();
      const first = await connect(owner, "world-1", "/ws", note);
      expect(first.welcome.role).toBe("Pilot");
      const second = await connect(owner, "world-2", "/ws", note);
      expect(second.welcome.role).toBe("Occupied");
      expect(second.welcome.gate.presence.worldPages).toBe(3);

      await home.takeOver();
      await first.see(frame => frame.kind === "Roster", first.received.length);
      expect(home.roles).toEqual(["Monitor"]);
      expect(first.roles).toEqual(["Pilot"]);
      expect(second.roles).toEqual(["Occupied"]);

      await second.takeOver();
      await first.see(frame => frame.kind === "RoleChanged" && frame.role === "Occupied");
      await second.see(frame => frame.kind === "RoleChanged" && frame.role === "Pilot");
      await second.page.close();
      await first.see(frame => frame.kind === "RoleChanged" && frame.role === "Pilot");
      expect(first.roles).toEqual(["Pilot", "Occupied", "Pilot"]);
      expect(second.roles).toEqual(["Occupied", "Pilot"]);
      const beforeWorldClose = home.received.length;
      await first.page.close();
      const update = await home.see(frame => frame.kind === "GateChanged"
        && frame.gate.presence.delegation === "Human" && frame.gate.presence.worldPages === 1, beforeWorldClose);
      if (update.frame.kind !== "GateChanged") throw new Error("主页缺少世界页关闭后的闸门更新");
      expect(update.frame.gate.presence.browserGraceUntil).toBeUndefined();
      expect(home.roles).toEqual(["Monitor"]);
      expect([...otherHome.invalid, ...first.invalid, ...second.invalid]).toEqual([]);
      note("两世界页关闭后 subject worldPages=1 delegation=Human grace=none home=Monitor");
    });

    await test.step("最后主页关闭后观测服务端 90 秒宽限和真实离场", async () => {
      const watcherStart = observer.received.length;
      await setDelegation("Agent");
      const homeOnly = await readGate();
      expect(homeOnly.presence).toMatchObject({ delegation: "Agent", worldPages: 1 });
      expect(homeOnly.presence.browserGraceUntil).toBeUndefined();
      expect(homeOnly.blockers).toEqual([]);
      await observer.see(seeSubject, watcherStart);

      const graceStart = observer.received.length;
      const requestedAt = Date.now();
      await home.page.close();
      const pageClosedAt = Date.now();
      expect(home.roles).toEqual(["Monitor"]);
      await expect.poll(async () => {
        const response = await owner.request.get(api + "agent/gate", { timeout: 5_000 });
        expect(response.status(), "读取最后主页关闭后的闸门").toBe(200);
        return getApiV1AgentGate200Response.parse(await response.json()).presence.worldPages;
      }, { timeout: 2_000 }).toBe(0);
      const firstGate = await readGate();
      expect(firstGate.presence.worldPages).toBe(0);
      expect(firstGate.blockers).toEqual([]);
      const expiry = Date.parse(firstGate.presence.browserGraceUntil ?? "");
      expect(expiry - requestedAt, "服务端宽限起点不能早于关闭最后主页").toBeGreaterThanOrEqual(graceMs);
      expect(expiry - pageClosedAt, "服务端观察到断线后应立即开始宽限").toBeLessThanOrEqual(graceMs + 2_000);
      note(`关闭最后主页 requested=${new Date(requestedAt).toISOString()} closed=${new Date(pageClosedAt).toISOString()} expiry=${new Date(expiry).toISOString()} worldPages=0 blockers=[]`);

      for (const elapsed of [15_000, 30_000, 45_000, 60_000, 75_000, 88_000]) {
        await delay(Math.max(0, expiry - graceMs + elapsed - Date.now()));
        const gate = await readGate();
        expect(gate.presence.worldPages).toBe(0);
        expect(gate.presence.browserGraceUntil).toBe(firstGate.presence.browserGraceUntil);
        expect(gate.blockers).toEqual([]);
        const lookedAt = await lookOpen();
        expect(lookedAt).toBeLessThan(expiry);
        note(`宽限中 elapsed=${lookedAt - (expiry - graceMs)}ms worldPages=0 blockers=[] look=200`);
      }

      const gone = await observer.see(frame => frame.kind === "Gone" && frame.account === subjectId,
        graceStart, Math.max(1_000, expiry + 8_000 - Date.now()));
      expect(gone.at).toBeGreaterThanOrEqual(expiry);
      expect(gone.at - expiry).toBeLessThanOrEqual(8_000);
      const graceRosters = observer.received.slice(graceStart)
        .filter(item => item.at < expiry && item.frame.kind === "Roster");
      expect(graceRosters.every(item => seeSubject(item.frame))).toBe(true);
      expect(graceRosters.at(-1)?.at ?? 0).toBeGreaterThan(expiry - 2_000);
      await observer.see(frame => frame.kind === "Roster" && !seeSubject(frame), observer.received.indexOf(gone) + 1);
      expect(observer.closed()).toBe(false);
      const blocked = await readGate();
      expect(blocked.presence.worldPages).toBe(0);
      expect(blocked.blockers).toEqual(["NoWorldPage"]);
      const paused = await agentGet("look");
      expect(paused.status()).toBe(423);
      expect(getApiV1AgentLookDefaultResponse.parse(await paused.json())).toEqual({ kind: "Paused", blockers: ["NoWorldPage"] });
      expect([...home.invalid, ...observer.invalid]).toEqual([]);
      note(`宽限到期 rosters=${graceRosters.length} Gone=${new Date(gone.at).toISOString()} close_to_Gone=${gone.at - requestedAt}ms expiry_to_Gone=${gone.at - expiry}ms worldPages=0 blockers=NoWorldPage look=423`);
    });
  } finally {
    mkdirSync(dirname(evidence), { recursive: true });
    writeFileSync(evidence, lines.join("\n") + "\n", "utf8");
    await Promise.all([owner.close(), viewer.close(), agent.dispose()]);
  }
});
