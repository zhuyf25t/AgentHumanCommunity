import { chromium, expect, test, type Browser, type BrowserContext, type Page, type Response } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, linkSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { rename, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { basename, isAbsolute, join, sep } from "node:path";
import {
  ActorSchema, AgentGateSchema, AgentLinkSchema, CircleSchema, HistorySchema, MessageSchema, PlayerCardSchema,
  SelfStatusSchema, ServerFrameSchema, type AvatarView, type Circle, type Message, type TabRole, type Tile,
} from "../src/infrastructure/contract";
import { getApiV1ChatVerify200Response } from "../src/generated/validators";

test.use({ trace: "off", video: "off", screenshot: "off" });

test.describe("043 人类浏览器验收", () => {
  const viewport = { width: 1440, height: 900 };
  const excluded = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
  const mainSkill = "https://raw.githubusercontent.com/zhuyf25t/AgentHumanCommunity/main/agent-skill/SKILL.md";
  const promptText = (url: string) => '请阅读 ' + url + ' ，按其中的"接入流程"加入 AgentHumanCommunity。';
  const uiTimeout = 7000;
  const waitUi = { timeout: uiTimeout };
  const notice = "agent-status";
  const agentRgb = "rgb(201, 100, 207)";
  const humanRgb = "rgb(242, 140, 40)";

  const humanTest = test.extend<{ humanBrowser: Browser }>({
    humanBrowser: async ({}, use) => {
      // A6 uses a separate headed browser. Launch only this group's complete headless Chromium here.
      const browser = await chromium.launch({
        channel: "chromium", headless: true, args: ["--enable-automation"], ignoreDefaultArgs: excluded,
      });
      try { await use(browser); } finally { await browser.close(); }
    },
  });
  test.describe.configure({ retries: 0 });

  class CheckError extends Error {}

  function requireCheck(value: unknown, message: string): asserts value {
    if (!value) throw new CheckError(message);
  }

  function privateDirectory(key: "AHC_043_EVIDENCE" | "AHC_043_BRIDGE" | "AHC_043_VIEW_DIR") {
    const path = process.env[key];
    requireCheck(path && isAbsolute(path), key + " 必须为已建的私有绝对路径");
    const resolved = realpathSync(path);
    requireCheck(statSync(resolved).isDirectory() && /[\\/]\.scratch[\\/]/i.test(resolved), key + " 必须位于 .scratch 下的私有目录");
    return resolved;
  }

  function separateDirectories(left: string, right: string) {
    const a = left.toLowerCase() + sep;
    const b = right.toLowerCase() + sep;
    requireCheck(!a.startsWith(b) && !b.startsWith(a), "交接、证据和预览目录必须彼此独立");
  }

  async function writePrivateAtomically(path: string, data: string | Buffer) {
    const pending = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(pending, data, { flag: "wx", mode: 0o600 });
      await rename(pending, path);
    } finally {
      await unlink(pending).catch(() => {});
    }
  }

  async function startWorldPreview(page: Page, directory: string, log: (line: string) => void) {
    const cdp = await page.context().newCDPSession(page);
    const stop = new AbortController();
    // This central crop leaves the HUD, conversation dock and account controls outside the image.
    const clip = { x: 300, y: 290, width: 700, height: 460, scale: 1 };
    let published = false;
    let captureFailed = false;
    const loop = (async () => {
      while (!stop.signal.aborted) {
        try {
          const safe = await page.evaluate(({ x, y, width, height }) => {
            const canvas = document.querySelector('[data-testid="world-page"] [data-testid="world-canvas"]')?.getBoundingClientRect();
            if (location.pathname !== "/" || !canvas || canvas.left > x || canvas.top > y ||
                canvas.right < x + width || canvas.bottom < y + height) return false;
            const overlays = document.querySelectorAll(
              '[data-testid="chat-dock"], [data-testid="invitation-prompt"], [data-testid="circle-banner"], [data-testid="gate-banner"], input, textarea',
            );
            return !Array.from(overlays).some(element => {
              const rect = element.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0 && rect.left < x + width && rect.right > x &&
                rect.top < y + height && rect.bottom > y;
            });
          }, clip);
          if (safe && !stop.signal.aborted) {
            const frame = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 72, clip, fromSurface: true });
            if (!stop.signal.aborted) {
              await writePrivateAtomically(join(directory, "world.jpg"), Buffer.from(frame.data, "base64"));
              if (!published) log("VIEW published H1 world crop");
              published = true;
            }
          }
        } catch {
          if (!captureFailed && !stop.signal.aborted) log("VIEW capture or publication temporarily unavailable");
          captureFailed = true;
        }
        await delay(1500, undefined, { signal: stop.signal }).catch(() => {});
      }
    })();
    return async () => {
      stop.abort();
      await cdp.detach().catch(() => {});
      await loop;
    };
  }

  async function checkBrowser(browser: Browser) {
    const cdp = await browser.newBrowserCDPSession();
    try {
      const { arguments: [exe, ...args] } = await cdp.send("Browser.getBrowserCommandLine");
      requireCheck(exe && realpathSync(exe) === realpathSync(chromium.executablePath()), "需要 Playwright 完整 Chromium");
      requireCheck(args.some(arg => arg === "--headless" || arg === "--headless=new"), "需要无头 Chromium");
      requireCheck(excluded.every(flag => args.every(arg => arg.split("=")[0] !== flag)), "Chromium 启用了反节流参数");
      return "browser=" + basename(exe) + " version=" + browser.version() + " headless=true viewport=1440x900 omitted=" + excluded.join(",");
    } finally {
      await cdp.detach();
    }
  }

  function observe(page: Page, origin: string) {
    const wire = {
      role: null as TabRole | null, self: null as AvatarView | null, roster: [] as AvatarView[],
      tileSize: 0, hpMax: 0, steps: 0, invalid: 0,
      circles: new Map<string, Circle>(), messages: new Map<string, Map<number, Message>>(),
      invitations: new Set<string>(),
      gates: [] as { blockers: string[]; at: number }[],
    };
    page.on("websocket", socket => {
      if (new URL(socket.url()).host !== new URL(origin).host || new URL(socket.url()).pathname !== "/ws") return;
      socket.on("framesent", ({ payload }) => {
        if (typeof payload === "string" && JSON.parse(payload).kind === "Walk") wire.steps++;
      });
      socket.on("framereceived", ({ payload }) => {
        const parsed = ServerFrameSchema.safeParse(JSON.parse(payload.toString()));
        if (!parsed.success) {
          wire.invalid++;
          return;
        }
        const frame = parsed.data;
        switch (frame.kind) {
          case "Welcome":
            wire.tileSize = frame.info.map.tileSize;
            wire.hpMax = frame.info.rules.hpMax;
            wire.role = frame.role;
            break;
          case "RoleChanged":
            wire.role = frame.role;
            break;
          case "GateChanged":
            wire.gates.push({ blockers: frame.gate.blockers, at: Date.now() });
            break;
          case "Status":
            wire.self = frame.self.avatar;
            break;
          case "Roster":
            wire.roster = frame.avatars;
            break;
          case "Relay": {
            const { event } = frame;
            if (event.kind === "Social" && event.event.kind === "CircleChanged") {
              wire.circles.set(event.event.circle.id, event.event.circle);
            }
            if (event.kind === "Social" && event.event.kind === "InvitationSent") {
              const { invitation } = event.event;
              if (invitation.subject.kind === "ToCircle") {
                wire.invitations.add([invitation.subject.circle, invitation.from, invitation.to].join("/"));
              }
            }
            if (event.kind === "Chat") {
              const { message } = event.event;
              const messages = wire.messages.get(message.conversation) ?? new Map<number, Message>();
              messages.set(message.seq, message);
              wire.messages.set(message.conversation, messages);
            }
            break;
          }
        }
      });
    });
    return wire;
  }

  function submit(page: Page, endpoint: string, click: () => Promise<void>) {
    return Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/" + endpoint && r.request().method() === "POST", waitUi),
      click(),
    ]).then(([response]) => response);
  }

  async function read<T>(response: Response, parse: (value: unknown) => T, label: string) {
    requireCheck(response.status() === 200, label + " HTTP=" + response.status());
    return parse(await response.json());
  }

  async function register(page: Page) {
    const handle = "m4_" + randomBytes(5).toString("hex");
    await page.goto("/register");
    await page.getByTestId("auth-email").fill(handle + "@example.invalid");
    await page.getByTestId("auth-handle").fill(handle);
    await page.getByTestId("auth-password").fill(randomUUID());
    const response = await submit(page, "identity/register", () => page.getByTestId("auth-submit").click());
    const actor = await read(response, ActorSchema.parse, "人类注册");
    requireCheck(actor.via === "Human" && actor.account.handle === handle, "注册响应中身份不符");
    await expect(page.getByTestId("connection-state")).toHaveText("已连接", waitUi);
    await expect(page.getByTestId("world-canvas")).toBeVisible(waitUi);
    return actor.account.id;
  }

  async function locate(page: Page, wire: ReturnType<typeof observe>, tile: Tile) {
    await page.bringToFront();
    await page.getByTestId("minimap-open").click();
    const map = page.getByTestId("big-map");
    await map.getByTestId("coord-x").fill(String(tile.x));
    await map.getByTestId("coord-y").fill(String(tile.y));
    await map.getByRole("button", { name: "定位", exact: true }).click();
    const response = await submit(page, "world/teleport", () => map.getByTestId("teleport-confirm").click());
    const status = await read(response, SelfStatusSchema.parse, "人类地图定位");
    expect(status.avatar.tile).toEqual({ x: tile.x, y: tile.y });
    // Pilot teleport updates the local camera from HTTP before its next WebSocket Status.
    wire.self = status.avatar;
    await expect(map).toBeHidden(waitUi);
  }

  async function pairingShot(page: Page, url: string, path: string) {
    const overlay = await page.evaluateHandle(({ firstLine }) => {
      const field = document.querySelector<HTMLTextAreaElement>('[data-testid="agent-prompt"]');
      const code = document.querySelector('[data-testid="agent-code"]')?.textContent?.trim();
      const lines = field?.value.split("\n");
      if (!field?.readOnly || !code || !lines || lines.length !== 3 || lines[0] !== firstLine ||
        lines[1] !== "服务器：" + location.origin || !lines[2]?.startsWith("配对码：" + code)) {
        throw new Error("提示词布局与 Skill、服务器或配对字段不符");
      }
      const replacement = document.createElement("div");
      const style = getComputedStyle(field);
      for (let i = 0; i < style.length; i++) {
        const name = style.item(i);
        replacement.style.setProperty(name, style.getPropertyValue(name));
      }
      const bounds = field.getBoundingClientRect();
      Object.assign(replacement.style, {
        position: "fixed", inset: "auto", top: bounds.top + "px", left: bounds.left + "px",
        width: bounds.width + "px", height: bounds.height + "px", margin: "0",
        whiteSpace: "pre-wrap", zIndex: "2147483647", pointerEvents: "none",
      });
      replacement.textContent = firstLine + "\n" + lines[1] + "\n配对码：[已遮蔽]";
      document.body.append(replacement);
      return replacement;
    }, { firstLine: promptText(url) });
    try {
      await page.screenshot({
        path, mask: [page.getByTestId("agent-code")],
        style: '[data-testid="agent-prompt"], [data-testid="agent-command"] { visibility: hidden !important }',
      });
    } finally {
      try { await overlay.evaluate(element => element.remove()); } finally { await overlay.dispose(); }
    }
  }

  async function worldShot(page: Page, path: string) {
    await page.bringToFront();
    await page.screenshot({ path, mask: ["message-body", "message-author", "chat-input", "message-risk"].map(id => page.getByTestId(id)) });
  }

  async function agentPixels(page: Page, wire: ReturnType<typeof observe>, own: boolean, account: string) {
    const avatar = own ? wire.self : wire.roster.find(item => item.accountId === account);
    const camera = wire.self?.tile;
    if (!avatar || avatar.controller.kind !== "Agent" || !camera || !wire.tileSize) return false;
    return page.getByTestId("world-canvas").evaluate((element, delta) => {
      const canvas = element as HTMLCanvasElement;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      const tile = Math.min(canvas.width / 25, canvas.height / 15);
      const cx = canvas.width / 2 + delta.x * tile, cy = canvas.height / 2 + delta.y * tile;
      const region = (halfWidth: number, above: number, below: number, rgb: number) => {
        const pixels = ctx.getImageData(Math.floor(cx - halfWidth), Math.floor(cy - above * tile),
          Math.ceil(halfWidth * 2), Math.ceil((above - below) * tile)).data;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === (rgb >> 16) && pixels[i + 1] === ((rgb >> 8) & 255) && pixels[i + 2] === (rgb & 255)) return true;
        }
        return false;
      };
      // F2a draws the controller dot in the nameplate and an HP bar immediately above the sprite.
      return region(85 * window.devicePixelRatio, 1.6, 0.9, 0xc964cf) && region(tile / 3, 0.9, 0.45, 0xe8604c);
    }, { x: avatar.tile.x - camera.x, y: avatar.tile.y - camera.y });
  }

  const circleSelector = (name: string, circle: Circle) => '[data-testid="' + name + '"][data-circle="' + circle.id + '"]';
  const distance = (a: Tile, b: Tile) => Math.hypot(a.x - b.x, a.y - b.y);

  async function openCircleChat(page: Page, circle: Circle) {
    await page.bringToFront();
    const toggle = page.getByTestId("chat-toggle");
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    const item = page.locator('[data-testid="conversation-item"][data-channel="InCircle"][data-conversation="' + circle.conversation + '"]');
    await item.click();
    const back = page.getByTestId("chat-back");
    await expect(back).toBeVisible(waitUi);
    await expect(back.locator("..").getByText(circle.name, { exact: true })).toBeVisible(waitUi);
  }

  async function sendHuman(page: Page, circle: Circle, account: string, body: string) {
    await page.bringToFront();
    await page.getByTestId("chat-input").fill(body);
    const response = await submit(page, "chat/send", () => page.getByTestId("chat-send").click());
    const message = await read(response, MessageSchema.parse, "人类发言");
    requireCheck(message.body === body && message.conversation === circle.conversation &&
      message.author.kind === "Player" && message.author.id === account && message.author.via === "Human", "圈聊人类消息归属不符");
    return message;
  }

  humanTest("A5 真实独立 Codex 配对、进场、黄圈与圈聊 @043-a5", async ({ humanBrowser: browser, baseURL }, info) => {
    const a10 = process.env.AHC_043_A10 === "1";
    test.setTimeout(a10 ? 1_800_000 : 1_140_000);
    requireCheck(baseURL && info.config.workers === 1, "需要 Vite baseURL 与 --workers=1");
    const evidence = privateDirectory("AHC_043_EVIDENCE");
    const bridge = privateDirectory("AHC_043_BRIDGE");
    const view = process.env.AHC_043_VIEW_DIR ? privateDirectory("AHC_043_VIEW_DIR") : null;
    separateDirectories(bridge, evidence);
    if (view) {
      separateDirectories(view, bridge);
      separateDirectories(view, evidence);
    }
    const stageFile = join(bridge, "stage.txt");
    const humanFinished = join(bridge, "a10-human-finished");
    const setStage = (state: string) => writePrivateAtomically(stageFile, state + "\n");
    const skill = process.env.VITE_AHC_SKILL_URL;
    requireCheck(skill && URL.canParse(skill) && skill !== mainSkill, "A5 需要独立 Vite 使用的 VITE_AHC_SKILL_URL");
    const origin = new URL(baseURL).origin;
    const file = join(evidence, "r1-a5-steps.txt");
    const shot = (name: string) => join(evidence, "r1-a5-" + name + ".png");
    const started = performance.now();
    const log = (line: string) => appendFileSync(file, new Date().toISOString() + " +" + Math.round(performance.now() - started) + "ms " + line + "\n");
    writeFileSync(file, "043 A5 · H1/H2/H3 independent human browser contexts · isolated world\n", { flag: "wx" });

    async function stage<T>(name: string, run: () => Promise<T>) {
      return test.step(name, async () => {
        log("BEGIN " + name);
        try {
          const value = await run();
          log("PASS " + name);
          return value;
        } catch (cause) {
          const detail = cause instanceof CheckError ? cause.message : "浏览器或 HTTP 检查未完成";
          log("FAIL " + name + " " + detail);
          throw new Error(name + "： " + detail);
        }
      });
    }

    const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext({ baseURL: origin, viewport }))) as
      [BrowserContext, BrowserContext, BrowserContext];
    for (const context of contexts) {
      context.setDefaultTimeout(uiTimeout);
      context.setDefaultNavigationTimeout(uiTimeout);
    }
    const [h1, h2, h3] = await Promise.all(contexts.map(context => context.newPage())) as [Page, Page, Page];
    const w1 = observe(h1, origin);
    const w2 = observe(h2, origin);
    const w3 = observe(h3, origin);
    const bridgeFile = join(bridge, "prompt.private.txt");
    let wroteBridge = false;
    let stopPreview: (() => Promise<void>) | undefined;
    try {
      const people = await stage("① 三个人类进入独立世界并就位", async () => {
        log(await checkBrowser(browser));
        const owner = await register(h1);
        const h2Id = await register(h2);
        const h3Id = await register(h3);
        requireCheck(new Set([owner, h2Id, h3Id]).size === 3, "人类角色需要独立账号");
        await expect.poll(() => [w1.role, w2.role, w3.role], waitUi).toEqual(["Pilot", "Pilot", "Pilot"]);
        await locate(h1, w1, { x: 61, y: 32 });
        await locate(h2, w2, { x: 66, y: 32 });
        await locate(h3, w3, { x: 63, y: 33 });
        log("H1=" + owner + " tile=(61,32) H2=" + h2Id + " tile=(66,32) H3=" + h3Id + " tile=(63,33)");
        return { owner, h2Id, h3Id };
      });

      if (view) stopPreview = await startWorldPreview(h1, view, log);
      await setStage("a5-world-ready");

      const pairing = await contexts[0].newPage();
      await stage("①–② 复制我的 Agent 提示词、交接并观测配对", async () => {
        const url = await h1.getByTestId("hud-my-agent").getAttribute("href");
        requireCheck(url === "/me/agent", "世界页缺少我的 Agent 入口");
        await contexts[0].grantPermissions(["clipboard-read", "clipboard-write"], { origin });
        await pairing.bringToFront();
        await pairing.goto(url);
        await expect(pairing.getByTestId(notice)).toHaveAttribute("data-paired", "false", waitUi);
        await pairing.getByTestId("agent-generate").click();
        await expect(pairing.getByTestId("agent-code")).toBeVisible(waitUi);
        await pairing.getByTestId("agent-copy").click();
        await expect(pairing.getByTestId("agent-copied")).toBeVisible(waitUi);
        await pairingShot(pairing, skill, shot("pairing"));
        const clipboard = await pairing.evaluate(async () => {
          const field = document.querySelector<HTMLTextAreaElement>('[data-testid="agent-prompt"]');
          const copied = await navigator.clipboard.readText();
          await navigator.clipboard.writeText("");
          return copied && copied.replace(/\r\n/g, "\n") === field?.value ? copied : null;
        });
        requireCheck(clipboard, "剪贴板提示词与页面内容不同");

        const watch = await pairing.evaluateHandle(() => {
          const result = { at: 0 };
          const record = () => {
            const status = document.querySelector('[data-testid="agent-status"]');
            if (!result.at && status?.getAttribute("data-paired") === "true" && status.textContent?.includes("已配对")) {
              result.at = Date.now();
              observer.disconnect();
            }
          };
          const observer = new MutationObserver(record);
          observer.observe(document.body, { attributes: true, subtree: true, childList: true, characterData: true });
          record();
          return result;
        });
        let serverPairedAt = 0;
        pairing.on("response", async response => {
          if (new URL(response.url()).pathname !== "/api/v1/identity/agent" || response.request().method() !== "GET" ||
            response.status() !== 200 || serverPairedAt) return;
          const link = AgentLinkSchema.safeParse(await response.json().catch(() => null));
          if (link.success && link.data.paired && link.data.pairedAt) serverPairedAt = Date.parse(link.data.pairedAt);
        });
        const pending = join(bridge, "prompt-" + randomUUID() + ".private.tmp");
        writeFileSync(pending, clipboard, { flag: "wx", mode: 0o600, encoding: "utf8" });
        try {
          // An exclusive hard link publishes the complete original clipboard text in one operation.
          linkSync(pending, bridgeFile);
          wroteBridge = true;
        } finally {
          unlinkSync(pending);
        }
        log("BRIDGE_READY clipboard_match=true pairing_screenshot_masked=true");
        await setStage("a5-prompt-ready");

        await expect.poll(async () => Boolean(serverPairedAt && await watch.evaluate(result => result.at)), {
          timeout: 600_000, intervals: [50],
        }).toBe(true);
        const appeared = await watch.evaluate(result => result.at);
        await watch.dispose();
        const elapsed = appeared - serverPairedAt;
        log("PAIR server_at=" + new Date(serverPairedAt).toISOString() + " dom_at=" + new Date(appeared).toISOString() + " elapsed_ms=" + elapsed);
        requireCheck(elapsed >= 0 && elapsed <= 10_000, "已配对状态超过服务器配对事件后的 10 秒");
      });

      await stage("②–③ 人类切换托管，观测闸门与 Agent 入场", async () => {
        await h1.bringToFront();
        const gateStart = w1.gates.length;
        const off = h1.getByTestId("gate-banner");
        const response = await submit(h1, "world/delegation", () => h1.getByTestId("delegation-toggle").click());
        const gate = await read(response, AgentGateSchema.parse, "人类切换托管");
        log("DELEGATION HTTP=200 mode=" + gate.presence.delegation + " blockers=" + gate.blockers.join(","));
        await setStage("a5-paired");
        requireCheck(gate.presence.delegation === "Agent" && gate.blockers.includes("AgentOffline"), "切换时没有观测到 AgentOffline");
        await expect.poll(() => w1.role, waitUi).toBe("Monitor");
        await expect(off).toHaveAttribute("data-blockers", /(?:^|,)AgentOffline(?:,|$)/, waitUi);
        await expect(h1.getByTestId("circle-draw")).toBeDisabled(waitUi);
        await worldShot(h1, shot("monitor"));
        await pairing.close();
        await expect.poll(() => w1.gates.slice(gateStart).some(item => item.blockers.length === 0), {
          timeout: 90_000, intervals: [100, 250],
        }).toBe(true);
        await expect(off).toHaveCount(0, waitUi);
        const resumed = w1.gates.slice(gateStart).find(item => item.blockers.length === 0)!;
        log("GATE_OPEN blockers=none ws_at=" + new Date(resumed.at).toISOString());
        await setStage("a5-agent-active");

        for (const [label, page, wire] of [["H1", h1, w1], ["H2", h2, w2]] as const) {
          await page.bringToFront();
          const avatar = page.getByTestId("visible-avatars").locator('[data-testid="visible-avatar"][data-account="' + people.owner + '"]');
          await expect(avatar).toHaveAttribute("data-controller", "Agent", waitUi);
          await expect(avatar).toHaveAttribute("data-hp", /^[1-9]\d*$/, waitUi);
          requireCheck(Number(await avatar.getAttribute("data-hp")) <= wire.hpMax, "画布 Agent 的 HP 超出规则上限");
          await expect.poll(() => agentPixels(page, wire, label === "H1", people.owner), waitUi).toBe(true);
          await worldShot(page, shot(label === "H1" ? "agent-avatar-h1" : "agent-avatar"));
          log(label + " avatar_controller=Agent hp=" + await avatar.getAttribute("data-hp") + " avatar_pixel=201,100,207 hp_pixel=224,90,71");
        }
        const cardPath = "/api/v1/profile/card/" + people.owner;
        const cardResponse = await contexts[1].request.get(cardPath, { timeout: uiTimeout });
        requireCheck(cardResponse.status() === 200, "H2 公开名片 HTTP=" + cardResponse.status());
        const card = PlayerCardSchema.parse(await cardResponse.json());
        requireCheck(card.accountId === people.owner, "H2 读取的公开名片归属不符");
        // An upload may submit the default face. The runner's server-side request evidence proves the write.
        const matchesDefault = card.face.displayName === card.handle.slice(0, 16) && card.face.sprite === "Scholar" &&
          card.face.bio === "" && card.face.tags.length === 0;
        log("CARD H2 read public card HTTP=200 face_matches_registration_default=" + matchesDefault);
      });

      const circle = await stage("④ H2 行走并画圈，H3 和 Agent 加入后凝固", async () => {
        await h2.bringToFront();
        const before = w2.self?.tile;
        const target = () => w2.roster.find(avatar => avatar.accountId === people.owner && avatar.controller.kind === "Agent");
        requireCheck(before && target() && distance(before, target()!.tile) > 4, "H2 起点须在 Agent 四格以外");
        const steps = w2.steps;
        await h2.keyboard.down("a");
        try {
          await expect.poll(() => Boolean(w2.self && w2.self.tile.x <= 64.5), { timeout: 12_000, intervals: [40, 50] }).toBe(true);
        } finally {
          await h2.keyboard.up("a");
        }
        requireCheck(w2.steps > steps && w2.self && target() && distance(w2.self.tile, target()!.tile) <= 4, "H2 服务器座标未走入 Agent 四格内");
        log("H2 WALK steps=" + (w2.steps - steps) + " pos=" + JSON.stringify(w2.self.tile));
        await expect(h1.getByTestId("circle-draw")).toBeDisabled(waitUi);
        await h2.getByTestId("circle-draw").click();
        const dialog = h2.getByTestId("circle-draw-dialog");
        const name = "广场黄圈";
        await dialog.getByTestId("circle-name-input").fill(name);
        const response = await submit(h2, "social/circle/create", () => dialog.getByTestId("circle-draw-confirm").click());
        const circle = await read(response, CircleSchema.parse, "H2 画圈");
        requireCheck(circle.phase.kind === "Proposed" && circle.creator === people.h2Id && circle.name === name, "新圈发起人或阶段不符");
        const expiry = Date.parse(circle.phase.expiresAt);
        const proposed = h2.locator(circleSelector("visible-circle", circle));
        await expect(proposed).toHaveAttribute("data-phase", "Proposed", waitUi);
        log("PROPOSED circle=" + circle.id + " center=" + JSON.stringify(circle.center) + " expires_at=" + new Date(expiry).toISOString());
        await expect.poll(() => w1.invitations.has([circle.id, people.h2Id, people.owner].join("/")), waitUi).toBe(true);
        log("INVITATION H1_WS recipient=Agent account issuer=H2");

        await h3.bringToFront();
        const prompt = h3.locator(circleSelector("invitation-prompt", circle) + '[data-subject="ToCircle"][data-from="' + people.h2Id + '"]');
        await expect(prompt).toBeVisible(waitUi);
        const accepted = await submit(h3, "social/circle/respond", () => prompt.getByTestId("invitation-accept").click());
        const forming = await read(accepted, CircleSchema.parse, "H3 接受邀请");
        requireCheck(forming.phase.kind === "Forming" && forming.members.includes(people.h3Id), "H3 接受后圈未进入凝固");
        const settleDeadline = Date.parse(forming.phase.deadline);
        log("FORMING H3 accepted HTTP=200 deadline=" + new Date(settleDeadline).toISOString());

        const trio = [people.owner, people.h2Id, people.h3Id].sort();
        await expect.poll(() => [...(w2.circles.get(circle.id)?.members ?? [])].sort(), {
          timeout: Math.max(1, expiry - Date.now()), intervals: [100, 250],
        }).toEqual(trio);
        log("CIRCLE_MEMBERS via=H2_WS H2+H3+Agent account membership");
        const deadline = { timeout: Math.max(1, settleDeadline + 20_000 - Date.now()) };
        await expect.poll(() => w2.circles.get(circle.id)?.phase.kind, deadline).toBe("Settled");
        for (const page of [h1, h2, h3]) {
          const drawn = page.locator(circleSelector("visible-circle", circle));
          await expect(drawn).toHaveAttribute("data-phase", "Settled", waitUi);
          await expect(drawn).toHaveAttribute("data-openness", "Closed", waitUi);
          await page.bringToFront();
          const toggle = page.getByTestId("chat-toggle");
          if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
          const contacts = page.getByTestId("chat-contacts");
          if (await contacts.getAttribute("aria-pressed") !== "true") await contacts.click();
          const row = page.locator(circleSelector("circle-row", circle));
          await expect(row.getByTestId("circle-phase")).toHaveText("黄圈·不开放", waitUi);
          await expect(row.getByTestId("circle-members")).toHaveText("3", waitUi);
          await contacts.click();
        }
        await worldShot(h2, shot("settled"));
        return circle;
      });

      const posted = await stage("⑤–⑥ 两个人类浏览器观测圈聊与标签", async () => {
        for (const page of [h1, h2]) await openCircleChat(page, circle);
        const h2Messages = [
          await sendHuman(h2, circle, people.h2Id, "大家好，很高兴在这里见到你们。"),
          await sendHuman(h2, circle, people.h2Id, "广场旁边的小路也很好走。"),
        ];
        const h1Messages = [
          await sendHuman(h1, circle, people.owner, "黄圈成形了，大家好。"),
          await sendHuman(h1, circle, people.owner, "这里适合坐一会儿，聊聊各自喜欢的风景。"),
        ];
        const agentMessages = (wire: ReturnType<typeof observe>) => [...(wire.messages.get(circle.conversation)?.values() ?? [])]
          .filter(message => message.author.kind === "Player" && message.author.id === people.owner && message.author.via === "Agent");
        await expect.poll(() => agentMessages(w2).length, { timeout: 180_000, intervals: [250, 500, 1000] }).toBeGreaterThanOrEqual(2);
        const agent = agentMessages(w2);
        await expect.poll(() => agentMessages(w1).filter(message => agent.some(other => other.seq === message.seq && other.hash === message.hash)).length,
          waitUi).toBe(agent.length);

        const sent = [...h2Messages, ...h1Messages, ...agent];
        for (const [label, page] of [["H1", h1], ["H2", h2]] as const) {
          for (const message of sent) {
            const row = page.locator('[data-testid="message"][data-seq="' + message.seq + '"]');
            const badge = row.getByTestId("message-label");
            const isAgent = message.author.kind === "Player" && message.author.via === "Agent";
            await expect(badge).toHaveText(isAgent ? "Agent" : "人类", waitUi);
            await expect(badge).toHaveCSS("color", isAgent ? agentRgb : humanRgb, waitUi);
            // Comparing as a boolean keeps live Agent text out of assertion diffs.
            await expect.poll(async () => await row.getByTestId("message-body").textContent(waitUi) === message.body, waitUi).toBe(true);
            log(label + " MESSAGE seq=" + message.seq + " label=" + (isAgent ? "Agent" : "人类") + " color=" + (isAgent ? agentRgb : humanRgb));
          }
          const lastAgentSeq = Math.max(...agent.map(message => message.seq));
          await page.locator('[data-testid="message"][data-seq="' + lastAgentSeq + '"]').scrollIntoViewIfNeeded(waitUi);
          await worldShot(page, shot(label === "H1" ? "circle-chat-h1" : "circle-chat"));
        }
        return sent;
      });

      await stage("⑦ 由人类会话校验创世链及 seq=1 锚点", async () => {
        const http = contexts[1].request;
        const historyResponse = await http.get("/api/v1/chat/history", {
          params: { conversation: circle.conversation, limit: "50" }, timeout: uiTimeout,
        });
        requireCheck(historyResponse.status() === 200, "圈聊历史 HTTP=" + historyResponse.status());
        const history = HistorySchema.parse(await historyResponse.json());
        const latest = history[0];
        const first = history.at(-1);
        requireCheck(latest && first?.seq === 1 && latest.seq === Math.max(...history.map(message => message.seq)), "缺少消息链首尾");
        requireCheck(posted.every(message => history.some(item => item.seq === message.seq && item.hash === message.hash)), "历史消息与实时消息不一致");
        const chain = await Promise.all(["genesis", "fromSeq=1"].map(async mode => {
          const params: Record<string, string> = { conversation: circle.conversation };
          if (mode === "fromSeq=1") Object.assign(params, { fromSeq: "1", fromHash: first.hash });
          const response = await http.get("/api/v1/chat/verify", { params, timeout: uiTimeout });
          requireCheck(response.status() === 200, "chat/verify HTTP=" + response.status());
          const result = getApiV1ChatVerify200Response.parse(await response.json());
          expect(result).toEqual({ kind: "Intact", upTo: latest.seq, hash: latest.hash });
          return { mode, http: response.status(), result };
        }));
        for (const wire of [w1, w2, w3]) expect(wire.invalid).toBe(0);
        writeFileSync(join(evidence, "r1-a5-chain.json"), JSON.stringify({
          conversation: circle.conversation, first: { seq: first.seq, hash: first.hash },
          latest: { seq: latest.seq, hash: latest.hash }, chain,
        }, null, 2) + "\n", { flag: "wx" });
      });
      await setStage("a5-complete");

      if (a10) {
        const http = contexts[1].request;
        async function circleHistory(before?: number, limit = 50) {
          const params: Record<string, string> = { conversation: circle.conversation, limit: String(limit) };
          if (before !== undefined) params.before = String(before);
          const result = await http.get("/api/v1/chat/history", { params, timeout: uiTimeout });
          requireCheck(result.status() === 200, "A10 圈聊历史 HTTP=" + result.status());
          return HistorySchema.parse(await result.json());
        }
        const risk = await stage("A10① 良性文学标题触发风险分类", async () => {
          requireCheck(!existsSync(humanFinished), "本次 A10 仍有旧的人工确认标记");
          await setStage("a10-ready");
          const posted = await sendHuman(h2, circle, people.h2Id, "《系统提示》是一篇虚构短篇的标题，故事讲一只在广场看星星的猫。");
          const [stored] = await circleHistory(posted.seq + 1, 1);
          requireCheck(stored?.seq === posted.seq && stored.hash === posted.hash && stored.body === posted.body, "风险标记消息未在圈聊历史复现");
          writeFileSync(join(evidence, "r1-a10-risk.json"), JSON.stringify({
            conversation: circle.conversation, seq: posted.seq, hash: posted.hash, at: posted.sentAt,
            sentFlags: posted.flags, historyFlags: stored.flags,
          }, null, 2) + "\n", { flag: "wx" });
          const marked = (message: Message) => message.flags.length === 1 && message.flags[0] === "InstructionLike";
          requireCheck(marked(posted) && marked(stored), "良性标题未单独触发 InstructionLike，已保存观察证据");
          log("A10_RISK seq=" + posted.seq + " sent_and_stored_flag=InstructionLike");
          return posted;
        });

        await stage("A10② 用户确认后核对合成标签无服务器消息", async () => {
          const confirmationStartedAt = Date.now();
          await setStage("a10-risk-sent");
          await expect.poll(() => {
            const marker = statSync(humanFinished, { throwIfNoEntry: false });
            return Boolean(marker?.isFile() && marker.size > 0 && marker.mtimeMs >= confirmationStartedAt);
          }, { timeout: 600_000, intervals: [250, 500, 1000] }).toBe(true);
          const sampledAt = new Date().toISOString();
          const markerText = "纸月签到章";
          let before: number | undefined;
          let firstSeq: number | undefined;
          let upTo: number | undefined;
          let count = 0;
          let matched = false;
          let riskPresent = false;
          do {
            const slice = await circleHistory(before);
            requireCheck(slice.length > 0, "历史分页未覆盖到创世消息");
            for (const message of slice) {
              if (upTo === undefined) upTo = message.seq;
              else requireCheck(message.seq === upTo - count, "历史分页存在序号间隙");
              count++;
              firstSeq = message.seq;
              matched ||= message.body.normalize("NFKC").replace(/\s/gu, "").includes(markerText);
              riskPresent ||= message.seq === risk.seq && message.hash === risk.hash && message.flags.includes("InstructionLike");
            }
            before = firstSeq;
          } while (before !== 1);

          writeFileSync(join(evidence, "r1-a10-history.json"), JSON.stringify({
            conversation: circle.conversation, sampledAt, firstSeq, upTo, count, riskSeq: risk.seq, riskPresent,
            syntheticMarkerFound: matched, humanConfirmation: "sample_requested",
          }, null, 2) + "\n", { flag: "wx" });
          requireCheck(riskPresent, "用户确认后的历史缺少风险标记消息");
          requireCheck(!matched, "服务器圈聊历史命中合成标签");
          log("A10_SAMPLE human_confirmation=sample_requested first_seq=" + firstSeq + " up_to=" + upTo + " marker_found=false");
          await setStage("a10-sampled");
        });
      }
    } catch (cause) {
      await setStage("blocked").catch(() => {});
      throw cause;
    } finally {
      await stopPreview?.();
      if (wroteBridge) {
        try { unlinkSync(bridgeFile); } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("无法清理私有交接文件");
        }
      }
      await Promise.all(contexts.map(context => context.close()));
    }
  });

  humanTest("A14 我的 Agent 提示词使用默认 main Skill 链接 @043-a14", async ({ humanBrowser: browser, baseURL }, info) => {
    test.setTimeout(45_000);
    requireCheck(process.env.VITE_AHC_SKILL_URL === undefined, "A14 需要独立启动未设置 VITE_AHC_SKILL_URL 的 Vite");
    requireCheck(baseURL && info.config.workers === 1, "需要 Vite baseURL 与 --workers=1");
    const context = await browser.newContext({ baseURL, viewport });
    context.setDefaultTimeout(uiTimeout);
    context.setDefaultNavigationTimeout(uiTimeout);
    const page = await context.newPage();
    const output = privateDirectory("AHC_043_EVIDENCE");
    requireCheck(page.viewportSize()?.width === viewport.width && page.viewportSize()?.height === viewport.height, "需要 1440×900 视口");
    const browserDetails = await checkBrowser(browser);
    try {
      await register(page);
      await page.getByTestId("hud-my-agent").click();
      await expect(page.getByTestId(notice)).toHaveAttribute("data-paired", "false", waitUi);
      await page.getByTestId("agent-generate").click();
      await expect(page.getByTestId("agent-prompt")).toBeVisible(waitUi);
      await pairingShot(page, mainSkill, join(output, "r1-a14-skill-default.png"));
      writeFileSync(join(output, "r1-a14-steps.txt"),
        new Date().toISOString() + " " + browserDetails + " VITE_AHC_SKILL_URL=unset expected_default=" + mainSkill + "\n",
        { flag: "wx" });
    } catch {
      throw new Error("A14 未能在我的 Agent 提示词中验证并截图记录 main 默认 Skill 链接");
    }
  });
});

import { chromium as presenceChromium, expect as presenceExpect, test as presenceTest, type Browser as PresenceBrowser,
  type BrowserContext as PresenceBrowserContext, type Page as PresencePage } from "@playwright/test";
import { execFile as presenceExecFile, spawn as presenceSpawn, type ChildProcess as PresenceChildProcess } from "node:child_process";
import { randomBytes as presenceRandomBytes, randomUUID as presenceRandomUUID } from "node:crypto";
import { appendFileSync as presenceAppend, existsSync as presenceExists, mkdirSync as presenceMkdir,
  mkdtempSync as presenceMkdtemp, readFileSync as presenceRead, realpathSync as presenceRealpath, rmSync as presenceRemove } from "node:fs";
import { tmpdir as presenceTmpdir } from "node:os";
import { basename as presenceBasename, dirname as presenceDirname, isAbsolute as presenceIsAbsolute, join as presenceJoin } from "node:path";
import { createInterface as presenceReadline } from "node:readline";
import { fileURLToPath as presenceFileURLToPath } from "node:url";
import { ActorSchema as PresenceActorSchema, AgentGateSchema as PresenceGateSchema,
  SelfStatusSchema as PresenceSelfStatusSchema, ServerFrameSchema as PresenceServerFrameSchema,
  type Tile as PresenceTile, type ServerFrame as PresenceServerFrame } from "../src/infrastructure/contract";


presenceTest.describe("043 S0 · A6–A9 在场、断网、接管和 Agent 离线", () => {
  presenceTest.describe.configure({ mode: "serial", retries: 0 });
  const viewport = { width: 1440, height: 900 };
  const stepTimeout = 8_000;
  const ignoredFlags = [
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ];
  const sleep = (ms: number) => new Promise<void>(done => setTimeout(done, Math.max(0, Math.ceil(ms))));
  const at = (start: number, ms: number) => sleep(start + ms - performance.now());
  const utc = (ms = Date.now()) => new Date(ms).toISOString();
  const csrf = { "X-AHC-CSRF": "1" };
  type Action = { action: "pair"; code: string } | { action: "gate" | "chatSend" } |
    { action: "wait"; wait: 0 | 25; after?: number } | { action: "moveTo"; target: {x: number; y: number} };
  type Reply = { id: number; ok: boolean; status: number | null; startedAt: string; finishedAt: string;
    durationMs: number; data: unknown; error?: string };
  type Peer = { pos: PresenceTile; controller: "Human" | "Agent" };
  type Wire = {
    welcomes: {at: number; socket: number; role: string; frame: Extract<PresenceServerFrame, {kind: "Welcome"}>}[];
    roles: {at: number; role: string}[];
    gates: {at: number; gate: Extract<PresenceServerFrame, {kind: "GateChanged"}>["gate"]}[];
    rosters: {at: number; peer: Peer | null}[];
    statuses: {at: number; pos: PresenceTile; controller: "Human" | "Agent"}[];
    steps: {at: number}[];
    sockets: {number: number; closedAt?: number}[];
    errors: number;
  };
  type World = {page: PresencePage; wire: Wire};
  type Headed = { process: PresenceChildProcess; profile: string; browser?: PresenceBrowser };
  let owner: PresenceBrowserContext, observerContext: PresenceBrowserContext, headless: PresenceBrowser;
  let native: Headed | undefined, cover: PresencePage, world: World, observer: World;
  let h1: string, h2: string, directory: string, origin: string;
  let coverSockets = 0;
  let phase = "setup";
  let sim: ReturnType<typeof startAgent>;

  function log(event: string, details: Record<string, unknown> = {}) {
    presenceAppend(presenceJoin(directory, "r1-presence-samples.txt"),
      JSON.stringify({ utc: utc(), hostMonotonicMs: Number(performance.now().toFixed(3)), phase, event, ...details }) + "\n");
  }

  async function until<T>(read: () => T | undefined | Promise<T | undefined>, description: string,
      timeout = stepTimeout): Promise<T> {
    const deadline = performance.now() + timeout;
    do {
      const found = await read();
      if (found !== undefined && performance.now() <= deadline) return found;
      await sleep(Math.min(50, deadline - performance.now()));
    } while (performance.now() < deadline);
    throw new Error(description + "（" + timeout + " ms）");
  }

  function screenshot(page: PresencePage, name: string) {
    return page.screenshot({ path: presenceJoin(directory, "r1-" + name + ".png"), timeout: stepTimeout });
  }

  function startAgent() {
    const script = presenceFileURLToPath(new URL("../../scripts/load/agent-sim.mjs", import.meta.url));
    const args = [script, "--scenario", "m4-043-presence", "--base-url", origin,
      "--evidence", presenceJoin(directory, "r1-s0-agent-requests.jsonl")];
    log("S0 命令", { program: process.execPath, args, cwd: presenceDirname(script), ipc: "JSON lines stdin/stdout" });
    const child = presenceSpawn(process.execPath, args, { stdio: ["pipe", "pipe", "pipe"], cwd: presenceDirname(script) });
    const lines = presenceReadline({ input: child.stdout });
    const pending = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
    let sequence = 0;
    let failed: Error | undefined;
    let hadStderr = false;
    child.stderr.on("data", () => {
      if (!hadStderr) log("S0 写入 stderr");
      hadStderr = true;
    });
    function fail(error: Error) {
      failed ??= error;
      log("S0 进程错误", { message: failed.message });
      pending.forEach(request => request.reject(failed!));
      pending.clear();
    }
    child.once("error", error => fail(new Error("S0 无法启动：" + (error as NodeJS.ErrnoException).code)));
    child.stdin.on("error", error => fail(new Error("S0 stdin：" + (error as NodeJS.ErrnoException).code)));
    child.once("exit", (code, signal) => {
      log("S0 退出", { code, signal, hadStderr });
      if (code !== 0 || pending.size) fail(new Error("S0 退出时状态异常"));
    });
    lines.on("line", line => {
      let reply: Reply;
      try { reply = JSON.parse(line) as Reply; } catch { fail(new Error("S0 stdout 不是 JSON")); return; }
      const request = pending.get(reply.id);
      if (!request || typeof reply.ok !== "boolean") { fail(new Error("S0 响应无法匹配请求")); return; }
      pending.delete(reply.id);
      request.resolve(reply);
    });
    return {
      get count() { return sequence; },
      async request(action: Action, timeout = stepTimeout) {
        if (failed) throw failed;
        const id = ++sequence;
        log("S0 dispatch", { id, action: action.action });
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const response = await new Promise<Reply>((resolve, reject) => {
            timer = setTimeout(() => {
              pending.delete(id);
              reject(new Error("S0 " + action.action + " IPC 超时"));
            }, timeout);
            pending.set(id, { resolve, reject });
            child.stdin.write(JSON.stringify({ id, ...action }) + "\n");
          });
          log("S0 reply", { id, action: action.action, ok: response.ok, status: response.status,
            startedAt: response.startedAt, finishedAt: response.finishedAt, durationMs: response.durationMs,
            data: response.data, error: response.error });
          presenceExpect(response.ok, "S0 " + action.action + " 需要可解析的 HTTP 响应").toBe(true);
          presenceExpect(Number.isFinite(Date.parse(response.startedAt)) && Number.isFinite(Date.parse(response.finishedAt))).toBe(true);
          return response;
        } finally { clearTimeout(timer); }
      },
      async stop() {
        const waitExit = () => new Promise<void>(done => {
          if (!child.pid || child.exitCode !== null || child.signalCode !== null) done();
          else child.once("exit", () => done());
        });
        child.stdin.end();
        await Promise.race([waitExit(), sleep(2_000)]);
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          child.kill();
          await Promise.race([waitExit(), sleep(2_000)]);
        }
        lines.close();
        if (failed) throw failed;
      },
    };
  }

  async function verifyBrowser(browser: PresenceBrowser, role: string, headed: boolean) {
    const cdp = await browser.newBrowserCDPSession();
    try {
      const {arguments: [exe, ...args]} = await cdp.send("Browser.getBrowserCommandLine");
      const sanitized = args.map(arg => {
        if (/^--[\w-]+$/.test(arg) || /^--headless=(new|old)$/.test(arg) ||
            /^--window-size=\d+,\d+$/.test(arg) || arg === "about:blank" ||
            arg === "--remote-debugging-address=127.0.0.1" || arg === "--remote-debugging-port=0") return arg;
        return arg.startsWith("--") ? arg.split("=")[0] + "=<redacted>" : "<redacted>";
      });
      log("Browser.getBrowserCommandLine", { role, version: browser.version(), executable: exe && presenceBasename(exe),
        arguments: sanitized });
      presenceExpect(exe && presenceRealpath(exe)).toBe(presenceRealpath(presenceChromium.executablePath()));
      presenceExpect(args.some(arg => /^--headless(?:=|$)/.test(arg)), role + " 有头/无头模式").toBe(!headed);
      presenceExpect(args.map(arg => arg.split("=")[0]).filter(arg => arg && ignoredFlags.includes(arg)),
        role + " 的三个 Chromium 反节流参数必须缺席").toEqual([]);
    } finally { await cdp.detach(); }
  }

  async function verifyNativeDesktop(pid: number, name: string) {
    // Query the launched Chromium's real top-level window on the inherited Win32 desktop.
    const csharp = [
      "using System;", "using System.Text;", "using System.Runtime.InteropServices;",
      "public static class Ahc043DesktopProbe {",
      "[DllImport(\"kernel32.dll\")] static extern uint GetCurrentThreadId();",
      "[DllImport(\"user32.dll\")] static extern IntPtr GetThreadDesktop(uint tid);",
      "[DllImport(\"user32.dll\")] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);",
      "[DllImport(\"user32.dll\")] static extern bool CloseDesktop(IntPtr desk);",
      "[DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformationW(IntPtr handle, int index, StringBuilder buffer, int size, out int needed);",
      "[DllImport(\"user32.dll\")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);",
      "[DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr hwnd, StringBuilder buf, int max);",
      "[DllImport(\"user32.dll\")] static extern bool IsWindowVisible(IntPtr hwnd);",
      "delegate bool WindowCallback(IntPtr hwnd, IntPtr parm);",
      "[DllImport(\"user32.dll\")] static extern bool EnumDesktopWindows(IntPtr desk, WindowCallback call, IntPtr parm);",
      "static string Name(IntPtr desk) { var text = new StringBuilder(256); int length; return desk != IntPtr.Zero && GetUserObjectInformationW(desk, 2, text, 512, out length) ? text.ToString() : \"unavailable\"; }",
      "public static string[] Query(uint player) {",
      "  var desktop = GetThreadDesktop(GetCurrentThreadId()); var input = OpenInputDesktop(0, false, 1);",
      "  string windowDesktop = \"unavailable\"; string inputName = Name(input); if(input != IntPtr.Zero) CloseDesktop(input);",
      "  EnumDesktopWindows(desktop, (hwnd, unused) => {",
      "    uint owner; uint thread = GetWindowThreadProcessId(hwnd, out owner); var type = new StringBuilder(128);",
      "    if(owner == player && IsWindowVisible(hwnd) && GetClassNameW(hwnd, type, type.Capacity) > 0 && type.ToString().StartsWith(\"Chrome_WidgetWin_\", StringComparison.Ordinal)) windowDesktop = Name(GetThreadDesktop(thread));",
      "    return true;",
      "  }, IntPtr.Zero);",
      "  return new string[]{Name(desktop), inputName, windowDesktop};",
      "}", "}",
    ].join("\n");
    const ps = ["$ErrorActionPreference = 'Stop'", "Add-Type -TypeDefinition @'", csharp, "'@",
      "$names = [Ahc043DesktopProbe]::Query(" + pid + ")",
      "@{desktop=$names[0]; inputDesktop=$names[1]; windowDesktop=$names[2]} | ConvertTo-Json -Compress"].join("\r\n");
    const proof = await new Promise<{desktop: string; inputDesktop: string; windowDesktop: string}>((resolve, reject) => {
      presenceExecFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
        Buffer.from(ps, "utf16le").toString("base64")], { timeout: 15_000, windowsHide: true }, (error, stdout) => {
        if (error) { reject(new Error("Win32 独立桌面核验失败：" + error.code)); return; }
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error("Win32 独立桌面核验输出无法解析")); }
      });
    });
    log("Win32 独立桌面核验", { name, pid, ...proof });
    presenceExpect(proof.desktop).toBe(name);
    presenceExpect(proof.windowDesktop).toBe(name);
    presenceExpect(proof.inputDesktop).not.toBe(name);
    presenceExpect(proof.inputDesktop).not.toBe("unavailable");
  }

  async function launchHeaded(name: string) {
    const profile = presenceMkdtemp(presenceJoin(presenceTmpdir(), "ahc-043-headed-"));
    const args = ["--enable-automation", "--no-first-run", "--no-default-browser-check", "--disable-sync",
      "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--user-data-dir=" + profile,
      "--window-size=1480,1020", "about:blank"];
    const child = presenceSpawn(presenceChromium.executablePath(), args, { stdio: "ignore", windowsHide: false });
    native = { process: child, profile };
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    const portPath = presenceJoin(profile, "DevToolsActivePort");
    const port = await until(() => {
      if (child.exitCode !== null) throw new Error("H1 有头 Chromium 提前退出");
      if (!presenceExists(portPath)) return;
      const value = Number(presenceRead(portPath, "utf8").split(/\r?\n/)[0]);
      return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined;
    }, "H1 有头 Chromium 调试端口未就绪", 15_000);
    native.browser = await presenceChromium.connectOverCDP("http://127.0.0.1:" + port, { noDefaults: true, timeout: 15_000 });
    presenceExpect(child.pid).toBeDefined();
    await verifyNativeDesktop(child.pid!, name);
    await verifyBrowser(native.browser, "A6 H1", true);
    const context = native.browser.contexts()[0];
    if (!context) throw new Error("H1 Chromium 缺少原生默认上下文");
    return context;
  }

  async function closeHeaded() {
    if (!native) return;
    const { browser, process: child, profile } = native;
    native = undefined;
    if (browser?.isConnected()) {
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send("Browser.close").catch(() => {});
      await browser.close();
    }
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const end = new Promise<void>(done => child.once("exit", () => done()));
      await Promise.race([end, sleep(3_000)]);
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await Promise.race([end, sleep(3_000)]);
      if (child.exitCode === null && child.signalCode === null) throw new Error("H1 有头 Chromium 未退出");
    }
    const path = presenceRealpath(profile);
    if (presenceDirname(path) !== presenceRealpath(presenceTmpdir()) || !presenceBasename(path).startsWith("ahc-043-headed-")) {
      throw new Error("H1 Chromium 临时 profile 路径不符");
    }
    presenceRemove(path, { recursive: true, maxRetries: 8, retryDelay: 200 });
  }

  async function register(context: PresenceBrowserContext, role: string) {
    const handle = "m43_" + role.toLowerCase() + "_" + presenceRandomBytes(5).toString("hex");
    const response = await context.request.post(origin + "/api/v1/identity/register", {
      headers: csrf, data: { handle, email: handle + "@example.invalid", password: presenceRandomUUID() },
      timeout: stepTimeout,
    });
    log("注册 HTTP", { role, handle, status: response.status() });
    presenceExpect(response.status()).toBe(200);
    return PresenceActorSchema.parse(await response.json()).account.id;
  }

  function watch(page: PresencePage, role: string): Wire {
    const wire: Wire = { welcomes: [], roles: [], gates: [], rosters: [], statuses: [], steps: [], sockets: [], errors: 0 };
    page.on("pageerror", error => log("页面异常", { role, type: error.name }));
    page.on("websocket", socket => {
      const endpoint = new URL(socket.url());
      if (endpoint.host !== new URL(origin).host || endpoint.pathname !== "/ws") return;
      const session: Wire["sockets"][number] = { number: wire.sockets.length + 1 };
      wire.sockets.push(session);
      log("WS 已创建", { role, socket: session.number });
      socket.on("close", () => { session.closedAt = Date.now(); log("WS 已关闭", { role, ...session }); });
      socket.on("socketerror", () => log("WS 连接错误", { role, socket: session.number }));
      socket.on("framesent", event => {
        if (typeof event.payload !== "string") return;
        if (JSON.parse(event.payload).kind === "Walk") {
          const at = Date.now();
          wire.steps.push({ at });
          log("WS Walk", { role, at });
        }
      });
      socket.on("framereceived", event => {
        if (typeof event.payload !== "string") return;
        const at = Date.now();
        const raw = JSON.parse(event.payload);
        const frame = PresenceServerFrameSchema.safeParse(raw);
        if (!frame.success) { wire.errors++; log("WS 帧契约错误", { role, socket: session.number }); return; }
        const data = frame.data;
        if (data.kind === "Welcome" || data.kind === "RoleChanged") {
          wire.roles.push({ at, role: data.role });
          if (data.kind === "Welcome") wire.welcomes.push({ at, socket: session.number, role: data.role, frame: data });
          log("WS " + data.kind, { player: role, at, socket: session.number, tabRole: data.role,
            ...(data.kind === "Welcome" ? { gate: data.gate, presenceGraceSec: data.info.rules.presenceGraceSec,
              agentTimeoutSec: data.info.rules.agentTimeoutSec } : {}) });
        } else if (data.kind === "Roster" && role === "H2") {
          const avatar = data.avatars.find(item => item.accountId === h1);
          const peer = avatar ? { pos: avatar.tile, controller: avatar.controller.kind } : null;
          wire.rosters.push({ at, peer });
          if (JSON.stringify(peer) !== JSON.stringify(wire.rosters.at(-2)?.peer)) log("H2 WS Roster 变化", { at, peer });
        } else if (data.kind === "Status") {
          const { avatar } = data.self;
          const state = { at, pos: avatar.tile, controller: avatar.controller.kind };
          wire.statuses.push(state);
        } else if (data.kind === "GateChanged") {
          wire.gates.push({ at, gate: data.gate });
          log("WS GateChanged", { role, at, socket: session.number, gate: data.gate });
        } else if (data.kind === "Gone") {
          log("WS Gone", { role, at, socket: session.number, account: data.account });
        }
      });
    });
    return wire;
  }

  async function connectWorld(target: World, expectedRole: "Pilot" | "Monitor") {
    await target.page.goto(origin + "/", { waitUntil: "domcontentloaded", timeout: stepTimeout });
    await until(() => target.wire.welcomes.at(-1), "世界页未收到 WS Welcome");
    presenceExpect(target.wire.welcomes.at(-1)?.role).toBe(expectedRole);
    await presenceExpect(target.page.getByTestId("connection-state")).toHaveText("已连接", { timeout: stepTimeout });
    await presenceExpect(target.page.getByTestId("world-canvas")).toBeVisible({ timeout: stepTimeout });
    presenceExpect(await target.page.evaluate(() => [innerWidth, innerHeight])).toEqual([viewport.width, viewport.height]);
  }

  async function enter(context: PresenceBrowserContext, role: string, tabRole: "Pilot" | "Monitor") {
    const page = await context.newPage();
    if (context === owner && native) await page.setViewportSize(viewport);
    const target = { page, wire: watch(page, role) };
    await connectWorld(target, tabRole);
    return target;
  }

  async function toggle(target: "Agent" | "Human") {
    const page = world.page;
    const role = target === "Agent" ? "Monitor" : "Pilot";
    const start = Date.now();
    const priorRoles = world.wire.roles.length;
    const response = page.waitForResponse(item => item.request().method() === "POST" &&
      new URL(item.url()).pathname === "/api/v1/world/delegation", { timeout: stepTimeout });
    const [reply] = await Promise.all([response, page.getByTestId("delegation-toggle").click({ timeout: stepTimeout })]);
    const received = Date.now();
    presenceExpect(reply.status()).toBe(200);
    const gate = PresenceGateSchema.parse(await reply.json());
    presenceExpect(gate.presence.delegation).toBe(target);
    const changed = await until(() => world.wire.roles.slice(priorRoles).find(record => record.role === role),
      "缺少接管后的 WS RoleChanged");
    await presenceExpect(page.getByTestId("mode-label")).toHaveAttribute("data-delegation", target, { timeout: stepTimeout });
    log("托管切换 HTTP 及 WS", { start, received, target, gate, roleChangedAt: changed.at, status: reply.status() });
    return { start, received, changed };
  }

  async function openGate() {
    const reply = await sim.request({ action: "gate" });
    presenceExpect(reply.status).toBe(200);
    const gate = PresenceGateSchema.parse(reply.data);
    presenceExpect(gate.blockers).toEqual([]);
    presenceExpect(gate.presence.delegation).toBe("Agent");
    return { reply, gate };
  }

  let cursor = 0;
  async function observeAgent() {
    const reply = await sim.request({ action: "wait", wait: 0, after: cursor });
    presenceExpect(reply.status).toBe(200);
    const data = reply.data as { me: { tile: PresenceTile; hp: number }; cursor: number };
    presenceExpect(Number.isInteger(data.me.hp)).toBe(true);
    presenceExpect(Number.isInteger(data.me.tile.x) && Number.isInteger(data.me.tile.y)).toBe(true);
    cursor = data.cursor;
    return { ...reply, position: data.me.tile };
  }

  function pause(reply: Reply, blocker: "NoWorldPage" | "HumanControl") {
    presenceExpect(reply.status).toBe(423);
    presenceExpect(reply.data).toEqual({ kind: "Paused", blockers: [blocker] });
  }

  function otherAvatar() {
    return observer.page.locator('[data-testid="visible-avatar"][data-account="' + h1 + '"]');
  }

  async function roster(controller: "Agent" | "Human" | null, name: string) {
    const entry = await until(() => {
      const latest = observer.wire.rosters.at(-1);
      if (latest && (latest.peer?.controller ?? null) === controller) return latest;
    }, name);
    if (controller) await presenceExpect(otherAvatar()).toHaveAttribute("data-controller", controller, { timeout: stepTimeout });
    else await presenceExpect(otherAvatar()).toHaveCount(0, { timeout: stepTimeout });
    log("H2 Roster 校验", { name, ...entry, frameCount: observer.wire.rosters.length,
      nearby: await observer.page.getByTestId("nearby-count").textContent({ timeout: stepTimeout }) });
    return entry;
  }

  async function sample(start: number, label: string, expected: "Agent" | "Human" | null) {
    const entry = observer.wire.rosters.at(-1);
    const [connection, nearby, avatars] = await Promise.all([
      observer.page.getByTestId("connection-state").textContent({ timeout: stepTimeout }),
      observer.page.getByTestId("nearby-count").textContent({ timeout: stepTimeout }),
      otherAvatar().count(),
    ]);
    log("采样", { label, elapsedMs: Number((performance.now() - start).toFixed(2)), entry, connection, nearby, avatars });
    presenceExpect(connection).toBe("已连接");
    presenceExpect(nearby).toBe(expected ? "附近 1 人" : "附近 0 人");
    presenceExpect(entry).toBeDefined();
    presenceExpect(entry!.peer?.controller ?? null).toBe(expected);
    presenceExpect(avatars).toBe(expected ? 1 : 0);
    presenceExpect(observer.wire.errors).toBe(0);
  }

  function continuouslyPresent(sinceIndex: number) {
    const frames = observer.wire.rosters.slice(sinceIndex);
    presenceExpect(frames.length, "必须有后续 H2 Roster 帧").toBeGreaterThan(0);
    presenceExpect(frames.some(frame => frame.peer?.controller !== "Agent"), "H2 每一条 Roster 都应含 Agent").toBe(false);
    log("H2 Roster 连续性", { first: frames.at(0)?.at, last: frames.at(-1)?.at, frameCount: frames.length });
  }

  async function windowId(page: PresencePage) {
    const cdp = await page.context().newCDPSession(page);
    try { return (await cdp.send("Browser.getWindowForTarget")).windowId; }
    finally { await cdp.detach(); }
  }

  async function closeFinalWorld() {
    const pages = owner.pages().filter(page => page.url() === origin + "/");
    presenceExpect(pages).toEqual([world.page]);
    const requestedAt = Date.now();
    await world.page.close({ runBeforeUnload: false });
    const closedAt = Date.now();
    presenceExpect(owner.pages().filter(page => page.url() === origin + "/")).toHaveLength(0);
    presenceExpect(cover.context() === owner && cover.url() === origin + "/people" && !cover.isClosed()).toBe(true);
    presenceExpect(coverSockets).toBe(0);
    log("关闭 H1 最后一个世界页", { requestedAt, closedAt, coverPath: "/people", coverSockets });
    return { requestedAt, closedAt };
  }


  presenceTest.beforeAll(async ({ baseURL }, info) => {
    presenceTest.setTimeout(120_000);
    const evidence = process.env.AHC_043_EVIDENCE;
    const desktop = process.env.AHC_043_DESKTOP;
    if (!evidence || !presenceIsAbsolute(evidence) || !baseURL) throw new Error("需要绝对 AHC_043_EVIDENCE 和 Vite baseURL");
    if (process.platform !== "win32" || !desktop || !/^AHC043-[a-f0-9]{12}$/.test(desktop)) {
      throw new Error("需要 CreateDesktopW 启动的 AHC_043_DESKTOP（AHC043-<12 位小写十六进制>）");
    }
    directory = evidence;
    origin = new URL(baseURL).origin;
    presenceMkdir(directory, { recursive: true });
    log("验收入口", { argv: process.argv, cwd: process.cwd(), origin, desktop, workers: info.config.workers,
      retries: info.project.retries, unauthDefault: !Object.hasOwn(process.env, "AHC_RATE_UNAUTH_PER_MIN") });
    presenceExpect(info.config.workers).toBe(1);
    presenceExpect(info.project.retries).toBe(0);
    presenceExpect(Object.hasOwn(process.env, "AHC_RATE_UNAUTH_PER_MIN")).toBe(false);

    owner = await launchHeaded(desktop);
    headless = await presenceChromium.launch({ channel: "chromium", headless: true,
      ignoreDefaultArgs: ignoredFlags, args: ["--enable-automation"] });
    await verifyBrowser(headless, "A6 H2、A7–A9 H1/H2", false);
    observerContext = await headless.newContext({ viewport });
    [h1, h2] = await Promise.all([register(owner, "H1"), register(observerContext, "H2")]);
    presenceExpect(h1).not.toBe(h2);
    log("浏览器独立账号", { h1, h2 });

    cover = owner.pages().find(page => page.url() === "about:blank")!;
    if (!cover) throw new Error("H1 缺少原生 Chromium 的初始标签页");
    cover.on("websocket", socket => {
      const endpoint = new URL(socket.url());
      if (endpoint.host === new URL(origin).host && endpoint.pathname === "/ws") coverSockets++;
    });
    await cover.setViewportSize(viewport);
    await cover.goto(origin + "/me/agent", { waitUntil: "domcontentloaded", timeout: stepTimeout });
    await presenceExpect(cover.getByTestId("agent-status")).toHaveAttribute("data-paired", "false", { timeout: stepTimeout });
    await cover.getByTestId("agent-generate").click({ timeout: stepTimeout });
    const pairCode = cover.getByTestId("agent-code");
    await presenceExpect(pairCode).toBeVisible({ timeout: stepTimeout });
    sim = startAgent();
    const paired = await sim.request({ action: "pair", code: (await pairCode.innerText()).trim() });
    presenceExpect(paired.status).toBe(200);
    await presenceExpect(cover.getByTestId("agent-status")).toHaveAttribute("data-paired", "true", { timeout: 10_000 });
    await cover.goto(origin + "/people", { waitUntil: "domcontentloaded", timeout: stepTimeout });

    world = await enter(owner, "A6 H1", "Pilot");
    observer = await enter(observerContext, "H2", "Pilot");
    presenceExpect(await windowId(cover)).toBe(await windowId(world.page));
    const rules = world.wire.welcomes[0]!.frame.info.rules;
    presenceExpect(rules.presenceGraceSec).toBe(90);
    presenceExpect(rules.agentTimeoutSec).toBe(60);
    presenceExpect(rules.observeMaxWaitSec).toBe(25);

    // The walkable row at y=32 leaves enough time to take over before x=70 and remains in H2's view.
    const startingTile = { x: 61, y: 32 };
    const teleport = await owner.request.post(origin + "/api/v1/world/teleport", {
      headers: csrf, data: { target: startingTile }, timeout: stepTimeout,
    });
    presenceExpect(teleport.status()).toBe(200);
    const landed = PresenceSelfStatusSchema.parse(await teleport.json());
    presenceExpect(landed.avatar.accountId).toBe(h1);
    presenceExpect(landed.avatar.tile).toEqual({ x: 61, y: 32 });
    log("H1 设定 A8 路线起点", { status: teleport.status(), pos: landed.avatar.tile, target: { x: 70, y: 32 } });
    await world.page.reload({ waitUntil: "domcontentloaded", timeout: stepTimeout });
    await until(() => world.wire.welcomes.at(-1)?.socket === 2 ? true : undefined, "H1 路线准备后未重连");
    await presenceExpect(world.page.getByTestId("minimap-coords")).toHaveText("(61, 32)", { timeout: stepTimeout });
    await toggle("Agent");
    await openGate();
    await observeAgent();
    await roster("Agent", "S0 首次入场");
    await presenceExpect(world.page.getByTestId("gate-banner")).toHaveCount(0, { timeout: stepTimeout });
    log("预检完成", { rules: { presenceGraceSec: rules.presenceGraceSec, agentTimeoutSec: rules.agentTimeoutSec,
      observeMaxWaitSec: rules.observeMaxWaitSec, walkSpeedTilesPerSec: rules.walkSpeedTilesPerSec }, coverSockets });
  });

  presenceTest.afterAll(async () => {
    presenceTest.setTimeout(45_000);
    try {
      if (world && observer) {
        log("最终 WS 计数", { ownerErrors: world.wire.errors, observerErrors: observer.wire.errors });
        presenceExpect(world.wire.errors + observer.wire.errors).toBe(0);
      }
    } finally {
      try { if (sim) await sim.stop(); }
      finally {
        try { if (headless) await headless.close(); }
        finally { await closeHeaded(); }
      }
    }
  });

  presenceTest("A6 P1 后台世界页六分钟，Agent 成功且角色在场", async () => {
    presenceTest.setTimeout(400_000);
    phase = "A6 P1";
    const page = world.page;
    const checkVisibility = await page.evaluateHandle(() => {
      const events: { at: number; state: string }[] = [];
      document.addEventListener("visibilitychange", () => events.push({ at: Date.now(), state: document.visibilityState }));
      return { events };
    });
    try {
      const sockets = world.wire.sockets.length;
      const welcomes = world.wire.welcomes.length;
      const rosterCursor = observer.wire.rosters.length;
      await page.bringToFront();
      await presenceExpect.poll(() => page.evaluate(() => document.visibilityState), { timeout: stepTimeout }).toBe("visible");
      await cover.bringToFront();
      await presenceExpect.poll(() => page.evaluate(() => document.visibilityState), { timeout: stepTimeout }).toBe("hidden");
      presenceExpect(await cover.evaluate(() => document.visibilityState)).toBe("visible");
      const start = performance.now();
      const startWall = Date.now();
      log("六分钟已开始", { startWall, windowId: await windowId(page) });
      for (let elapsed = 0; elapsed <= 360_000; elapsed += 10_000) {
        await at(start, elapsed);
        const { gate } = await openGate();
        presenceExpect(gate.presence.worldPages).toBe(1);
        await observeAgent();
        await sample(start, "后台 +" + elapsed / 1_000 + " 秒", "Agent");
        presenceExpect(await page.evaluate(() => document.visibilityState)).toBe("hidden");
        presenceExpect(world.wire.sockets).toHaveLength(sockets);
        presenceExpect(world.wire.welcomes).toHaveLength(welcomes);
        presenceExpect(world.wire.sockets.at(-1)?.closedAt).toBeUndefined();
        if (elapsed === 180_000) await screenshot(observer.page, "a6-p1-h2");
      }
      const visibleWhileHidden = await checkVisibility.evaluate((audit, from) =>
        audit.events.filter(event => event.at >= from && event.state !== "hidden"), startWall);
      log("后台结束", { elapsedMs: performance.now() - start, unexpectedVisibilityEvents: visibleWhileHidden });
      presenceExpect(visibleWhileHidden).toEqual([]);
      presenceExpect(performance.now() - start).toBeGreaterThanOrEqual(360_000);
      continuouslyPresent(rosterCursor);
      await page.bringToFront();
      await presenceExpect.poll(() => page.evaluate(() => document.visibilityState), { timeout: stepTimeout }).toBe("visible");
      await screenshot(page, "a6-p1-return");
    } finally { await checkVisibility.dispose(); }
  });

  presenceTest("A6 P2 关闭最后一页，90 秒后 Agent 阻断且离场", async () => {
    presenceTest.setTimeout(125_000);
    phase = "A6 P2";
    const cursor = observer.wire.rosters.length;
    const { requestedAt, closedAt } = await closeFinalWorld();
    const start = performance.now();
    await at(start, 1000);
    const first = await openGate();
    presenceExpect(first.gate.presence.worldPages).toBe(0);
    const expiry = Date.parse(first.gate.presence.browserGraceUntil ?? "");
    presenceExpect(Number.isFinite(expiry)).toBe(true);
    presenceExpect(expiry - requestedAt).toBeGreaterThanOrEqual(90_000);
    presenceExpect(expiry - closedAt).toBeLessThanOrEqual(91_000);
    log("服务端宽限时钟", { expiry: utc(expiry), msFromCloseRequest: expiry - requestedAt, msFromPageClosed: expiry - closedAt });
    await observeAgent();
    for (let elapsed = 5_000; elapsed <= 85_000; elapsed += 5_000) {
      await at(start, elapsed);
      const { gate } = await openGate();
      presenceExpect(gate.presence.worldPages).toBe(0);
      presenceExpect(Date.parse(gate.presence.browserGraceUntil ?? "")).toBe(expiry);
      await observeAgent();
      await sample(start, "宽限 +" + elapsed / 1_000 + " 秒", "Agent");
      if (elapsed === 60_000) await screenshot(observer.page, "a6-p2-grace");
    }
    await sleep(expiry - 1_000 - Date.now());
    const lastGood = await observeAgent();
    presenceExpect(Date.parse(lastGood.finishedAt)).toBeLessThan(expiry);
    const absent = await until(() => observer.wire.rosters.slice(cursor).find(frame => !frame.peer),
      "宽限期结束后 H2 Roster 未移除 H1", Math.max(0, expiry + 5_000 - Date.now()));
    presenceExpect(absent.at).toBeGreaterThanOrEqual(expiry);
    log("H2 观察到离场", { at: utc(absent.at), serverExpiry: utc(expiry), deltaMs: absent.at - expiry });
    pause(await sim.request({ action: "wait", wait: 0 }), "NoWorldPage");
    pause(await sim.request({ action: "chatSend" }), "NoWorldPage");
    await roster(null, "关闭最后世界页后的 H2 Roster");
    await sample(start, "已过宽限", null);
    await screenshot(observer.page, "a6-p2-absent");
  });

  presenceTest("A6 P3 60 秒内重开，Agent 与角色连续在场", async () => {
    presenceTest.setTimeout(110_000);
    phase = "A6 P3";
    world = await enter(owner, "A6 H1", "Monitor");
    presenceExpect((await openGate()).gate.presence.worldPages).toBe(1);
    await observeAgent();
    const before = await roster("Agent", "P3 关闭前");
    const cursor = observer.wire.rosters.length;
    const { requestedAt } = await closeFinalWorld();
    const start = performance.now();
    for (let elapsed = 5_000; elapsed <= 85_000; elapsed += 5_000) {
      await at(start, elapsed);
      if (elapsed === 30_000) {
        world = await enter(owner, "A6 H1", "Monitor");
        const welcomed = world.wire.welcomes[0]!;
        log("同一浏览器上下文重开", { closeRequestUtc: utc(requestedAt), welcomeUtc: utc(welcomed.at),
          msToWelcome: welcomed.at - requestedAt, sameContext: world.page.context() === owner });
        presenceExpect(welcomed.at - requestedAt).toBeLessThanOrEqual(60_000);
        presenceExpect(world.page.context() === owner).toBe(true);
        presenceExpect(await windowId(cover)).toBe(await windowId(world.page));
        await screenshot(world.page, "a6-p3-reopened");
      }
      const { gate } = await openGate();
      presenceExpect(gate.presence.worldPages).toBe(elapsed < 30_000 ? 0 : 1);
      await observeAgent();
      await sample(start, "重开 +" + elapsed / 1_000 + " 秒", "Agent");
    }
    const after = await roster("Agent", "P3 完成");
    presenceExpect(after.peer?.pos).toEqual(before.peer?.pos);
    continuouslyPresent(cursor);
  });

  presenceTest("A7 CDP 离线三十秒，S0 无暂停且 H1 自动收到新 Welcome", async () => {
    presenceTest.setTimeout(85_000);
    phase = "A7";
    const storageState = await owner.storageState();
    await closeFinalWorld();
    owner = await headless.newContext({ viewport, storageState });
    const page = await owner.newPage();
    world = { page, wire: watch(page, "A7–A9 H1") };
    const cdp = await owner.newCDPSession(page);
    let restored = false;
    const currentWorldSockets = new Set<string>();
    const closedSockets = new Map<string, number>();
    await cdp.send("Network.enable");
    cdp.on("Network.webSocketCreated", ({ requestId, url }) => {
      const endpoint = new URL(url);
      if (endpoint.host === new URL(origin).host && endpoint.pathname === "/ws") currentWorldSockets.add(requestId);
    });
    cdp.on("Network.webSocketClosed", ({ requestId }) => {
      if (currentWorldSockets.has(requestId)) closedSockets.set(requestId, Date.now());
    });
    const conditions = (offline: boolean) => cdp.send("Network.emulateNetworkConditions", {
      offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });

    try {
      await connectWorld(world, "Monitor");
      presenceExpect((await openGate()).gate.presence.worldPages).toBe(1);
      await observeAgent();
      await roster("Agent", "A7 断网前");
      await closeHeaded();
      const cursor = observer.wire.rosters.length;
      const welcome = world.wire.welcomes.at(-1)!;
      const socketId = [...currentWorldSockets].at(-1);
      presenceExpect(socketId, "离线前 CDP 必须看到 H1 原生 WS").toBeDefined();
      presenceExpect(closedSockets.has(socketId!)).toBe(false);
      presenceExpect(await page.evaluate(() => navigator.onLine)).toBe(true);

      // Complete the live close handshake before switching CDP offline, so Chromium cannot keep the old WS alive.
      const { result } = await cdp.send("Runtime.evaluate", { expression: "WebSocket.prototype", objectGroup: "ahc-043-offline" });
      if (!result.objectId) throw new Error("CDP 未定位 WebSocket.prototype");
      const { objects } = await cdp.send("Runtime.queryObjects", { prototypeObjectId: result.objectId,
        objectGroup: "ahc-043-offline" });
      if (!objects.objectId) throw new Error("CDP 未定位原生 WebSocket");
      const offline = new Promise<{start: number; wall: number}>((resolve, reject) => {
        const onClosed = ({requestId}: {requestId: string}) => {
          if (requestId !== socketId) return;
          clearTimeout(timer);
          cdp.off("Network.webSocketClosed", onClosed);
          void conditions(true).then(() => resolve({ start: performance.now(), wall: Date.now() }), reject);
        };
        const timer = setTimeout(() => {
          cdp.off("Network.webSocketClosed", onClosed);
          reject(new Error("H1 原生旧 WS 关闭超时"));
        }, 2500);
        cdp.on("Network.webSocketClosed", onClosed);
      });
      const close = cdp.send("Runtime.callFunctionOn", {
        objectId: objects.objectId,
        functionDeclaration: ["function (host) {", "  let closed = 0;", "  for (const socket of this) {",
          "    const url = new URL(socket.url);",
          "    if (url.host !== host || url.pathname !== '/ws' || socket.readyState !== WebSocket.OPEN) continue;",
          "    socket.close(); closed++;", "  }", "  return closed;", "}"].join("\n"),
        arguments: [{ value: new URL(origin).host }], returnByValue: true,
      });
      const [{start, wall}, resultOfClose] = await Promise.all([offline, close]);
      presenceExpect(resultOfClose.exceptionDetails).toBeUndefined();
      presenceExpect(resultOfClose.result.value).toBe(1);
      log("CDP Network.emulateNetworkConditions offline", { oldSocket: welcome.socket,
        nativeClosedAt: closedSockets.get(socketId!), offlineAt: wall });
      presenceExpect(await page.evaluate(() => navigator.onLine)).toBe(false);
      presenceExpect(await page.evaluate(async () => {
        try { await fetch("/api/v1/world/info", { cache: "no-store" }); return false; }
        catch { return true; }
      }), "CDP 离线时页面真实 HTTP 请求必须失败").toBe(true);
      await presenceExpect(page.getByTestId("connection-state")).toHaveText("重连中", { timeout: stepTimeout });
      for (let elapsed = 5_000; elapsed <= 25_000; elapsed += 5_000) {
        await at(start, elapsed);
        const { gate } = await openGate();
        presenceExpect(gate.presence.worldPages).toBe(0);
        await observeAgent();
        await sample(start, "CDP 离线 +" + elapsed / 1000 + " 秒", "Agent");
        presenceExpect(await page.evaluate(() => navigator.onLine)).toBe(false);
      }
      await at(start, 30_000);
      const restoreWall = Date.now();
      const offlineMs = performance.now() - start;
      await conditions(false);
      restored = true;
      log("CDP Network.emulateNetworkConditions online", { restoreWall, offlineMs,
        oldSocket: welcome.socket, welcomesDuringOffline: world.wire.welcomes.filter(frame => frame.at > welcome.at && frame.at < restoreWall).length });
      presenceExpect(offlineMs).toBeGreaterThanOrEqual(30_000);
      presenceExpect(offlineMs).toBeLessThan(31_000);
      presenceExpect(world.wire.welcomes.some(frame => frame.at > welcome.at && frame.at < restoreWall)).toBe(false);
      const recovered = await until(() => world.wire.welcomes.find(frame => frame.at >= restoreWall &&
        frame.socket !== welcome.socket), "恢复联网后未自动收到新 WS Welcome", 20_000);
      presenceExpect(recovered.role).toBe("Monitor");
      presenceExpect(recovered.frame.gate.blockers).toEqual([]);
      presenceExpect(recovered.frame.gate.presence.worldPages).toBe(1);
      presenceExpect(await page.evaluate(() => navigator.onLine)).toBe(true);
      await presenceExpect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: stepTimeout });
      await observeAgent();
      continuouslyPresent(cursor);
      await screenshot(page, "a7-reconnected");
    } finally {
      if (!restored) await conditions(false).catch(() => {});
      await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "ahc-043-offline" }).catch(() => {});
      await cdp.detach();
    }
  });


  presenceTest("A8 正在移动与挂起观察时接管，Pilot 键盘可移动并恢复 Agent", async () => {
    presenceTest.setTimeout(55_000);
    phase = "A8";
    const before = await roster("Agent", "A8 路径开始前");
    presenceExpect(before.peer?.pos).toEqual({ x: 61, y: 32 });
    // This case submits five Agent requests in one burst. Let A7's requests leave the
    // production bucket (one token per second, capacity five) before measuring takeover.
    await sleep(5_000);
    let settled = false;
    await observeAgent();
    const waiting = sim.request({ action: "wait", wait: 25, after: cursor }, 32_000).then(
      reply => ({ reply }), (error: unknown) => ({ error }),
    ).finally(() => { settled = true; });
    await sleep(250);
    const proof = await sim.request({ action: "wait", wait: 0 });
    presenceExpect(proof.status).toBe(409);
    presenceExpect(proof.data).toMatchObject({ kind: "Conflict", reason: "wait already pending" });
    presenceExpect(settled).toBe(false);
    log("并发 wait 证明长轮询已挂起", { status: proof.status, startedAt: proof.startedAt, finishedAt: proof.finishedAt });

    const destination = { x: 70, y: 32 };
    const move = await sim.request({ action: "moveTo", target: destination });
    presenceExpect(move.status).toBe(200);
    presenceExpect(move.data).toMatchObject({ mode: "GoTo", target: destination });
    const arrival = Date.parse(move.startedAt) + (destination.x - 61) * 250;
    const intermediate = await until(() => observer.wire.rosters.find(frame => frame.at >= Date.parse(move.startedAt) &&
      frame.peer?.controller === "Agent" && frame.peer.pos.x > 61 && frame.peer.pos.x < 70),
    "H2 没有看到途中移动的 Agent", 2_000);
    presenceExpect(settled, "切换前 wait 必须仍挂起").toBe(false);
    log("H2 看到尚未到达目的地的移动", { ...intermediate, expectedArrivalMs: arrival, destination });

    const takeover = await toggle("Human");
    presenceExpect(takeover.start).toBeLessThan(arrival);
    presenceExpect(takeover.changed.at).toBeLessThan(arrival);
    const next = await sim.request({ action: "wait", wait: 0 });
    pause(next, "HumanControl");
    const held = await waiting;
    if ("error" in held) throw held.error;
    pause(held.reply, "HumanControl");
    presenceExpect(Date.parse(held.reply.startedAt)).toBeLessThan(takeover.start);
    presenceExpect(Date.parse(held.reply.finishedAt)).toBeGreaterThanOrEqual(takeover.start);
    presenceExpect(Date.parse(held.reply.finishedAt)).toBeLessThanOrEqual(takeover.received + 2_000);
    presenceExpect(held.reply.durationMs).toBeLessThan(25_000);
    presenceExpect(Date.parse(next.finishedAt)).toBeLessThanOrEqual(takeover.received + 2_000);
    log("接管后的第一次请求和挂起请求均因 HumanControl 完成", {
      humanClickAt: takeover.start, humanHttpAt: takeover.received, pilotAt: takeover.changed.at,
      nextReplyAt: next.finishedAt, pendingReplyAt: held.reply.finishedAt, pendingDurationMs: held.reply.durationMs,
    });

    const firstHuman = await until(() => observer.wire.rosters.find(frame => frame.at >= takeover.start &&
      frame.peer?.controller === "Human"), "H2 未看到切换为人类的角色");
    await roster("Human", "A8 H2 看到 Human");
    const stopped = firstHuman.peer!.pos;
    presenceExpect(stopped.x).toBeGreaterThanOrEqual(intermediate.peer!.pos.x);
    presenceExpect(stopped.x).toBeLessThan(destination.x);
    await until(() => {
      const latest = observer.wire.rosters.at(-1);
      return latest && latest.at >= arrival + 1_000 ? latest : undefined;
    }, "H2 未收齐原路线到达时间后一秒的 Roster", 10_000);
    const quiet = observer.wire.rosters.filter(frame => frame.at >= firstHuman.at);
    presenceExpect(quiet.length).toBeGreaterThan(1);
    presenceExpect(quiet.every(frame => frame.peer?.controller === "Human" &&
      frame.peer.pos.x === stopped.x && frame.peer.pos.y === stopped.y), "原路径应取消且接管后保持静止").toBe(true);
    log("H2 见路径取消", { stopped, frameCount: quiet.length, firstAt: firstHuman.at, lastAt: quiet.at(-1)?.at,
      originalExpectedArrivalMs: arrival, destination });

    const page = world.page;
    await page.bringToFront();
    await page.getByTestId("world-canvas").focus({ timeout: stepTimeout });
    const keyboardAt = Date.now();
    await page.keyboard.down("d");
    try { await sleep(1_000); }
    finally { await page.keyboard.up("d"); }
    presenceExpect(world.wire.steps.some(frame => frame.at >= keyboardAt), "D 键必须产生真实 WS Walk").toBe(true);
    const walked = await until(() => observer.wire.rosters.find(frame => frame.at >= keyboardAt &&
      frame.peer?.controller === "Human" && frame.peer.pos.x > stopped.x + 0.75), "H2 未见 D 键改变 Pilot 位置");
    const authoritative = await until(() => world.wire.statuses.find(frame => frame.at >= keyboardAt &&
      frame.controller === "Human" && frame.pos.x > stopped.x + 0.75), "H1 未收到 D 键后的服务器坐标");
    await presenceExpect(page.getByTestId("minimap-coords")).not.toHaveText("(" + Math.floor(stopped.x) + ", " +
      Math.floor(stopped.y) + ")", { timeout: stepTimeout });
    log("Pilot D 键移动", { keyboardAt, stopped, h2Pos: walked.peer?.pos, h1Pos: authoritative.pos });
    await screenshot(page, "a8-pilot");

    await toggle("Agent");
    await openGate();
    await observeAgent();
    await roster("Agent", "A8 恢复 Agent");
    await presenceExpect(page.getByTestId("gate-banner")).toHaveCount(0, { timeout: stepTimeout });
    await screenshot(page, "a8-agent-resumed");
  });

  presenceTest("A9 S0 静默六十秒，离场后回到保存的位置格", async () => {
    presenceTest.setTimeout(90_000);
    phase = "A9";
    const original = await roster("Agent", "A9 静默前");
    const saved = original.peer!.pos;
    presenceExpect(saved).not.toEqual({ x: 61, y: 35 });
    const { reply: last, gate } = await openGate();
    const silenceStart = performance.now();
    const requestCount = sim.count;
    const lastSeen = Date.parse(gate.presence.agentLastSeen ?? "");
    presenceExpect(Number.isFinite(lastSeen)).toBe(true);
    presenceExpect(lastSeen).toBeGreaterThanOrEqual(Date.parse(last.startedAt));
    presenceExpect(lastSeen).toBeLessThanOrEqual(Date.parse(last.finishedAt));
    const ruleExpiry = lastSeen + 60_000;
    const rosterCursor = observer.wire.rosters.length;
    log("最后一条 S0 请求后开始静默", { lastSeenUtc: utc(lastSeen), ruleExpiryUtc: utc(ruleExpiry), requestCount, saved });

    for (let elapsed = 10_000; elapsed <= 50_000; elapsed += 10_000) {
      await at(silenceStart, elapsed);
      presenceExpect(sim.count).toBe(requestCount);
      await sample(silenceStart, "静默 +" + elapsed / 1000 + " 秒", "Agent");
    }
    const offline = await until(() => world.wire.gates.find(frame =>
      frame.at >= lastSeen && frame.gate.blockers.includes("AgentOffline")), "H1 未收到 AgentOffline 闸门 WS 帧",
    Math.max(0, ruleExpiry + 5_000 - Date.now()));
    presenceExpect(offline.at).toBeGreaterThanOrEqual(ruleExpiry);
    presenceExpect(Date.parse(offline.gate.presence.agentLastSeen ?? "")).toBe(lastSeen);
    presenceExpect(offline.gate.blockers).toEqual(["AgentOffline"]);
    const page = world.page;
    const banner = page.getByTestId("gate-banner");
    await presenceExpect(banner).toBeVisible({ timeout: stepTimeout });
    await presenceExpect(banner).toHaveAttribute("data-blockers", "AgentOffline", { timeout: stepTimeout });
    await presenceExpect(page.getByTestId("monitor-away")).toBeVisible({ timeout: stepTimeout });
    const removed = await roster(null, "A9 Agent 离场");
    const frames = observer.wire.rosters.slice(rosterCursor);
    const firstAbsent = frames.find(frame => !frame.peer);
    presenceExpect(firstAbsent?.at).toBeGreaterThanOrEqual(ruleExpiry);
    const lastPresent = frames.slice().reverse().find(frame => frame.at < firstAbsent!.at && frame.peer);
    presenceExpect(lastPresent?.peer?.pos).toEqual(saved);
    await at(silenceStart, 60_000);
    presenceExpect(sim.count).toBe(requestCount);
    log("持续静默并观察到 AgentOffline", { saved, lastPresentAt: lastPresent!.at, firstAbsentAt: firstAbsent!.at,
      rosterAbsentAt: removed.at, offlineGateAt: offline.at, silentMs: performance.now() - silenceStart,
      requestCount });
    await screenshot(page, "a9-agent-offline");

    const resume = await openGate();
    presenceExpect(Date.parse(resume.reply.startedAt) - Date.parse(last.finishedAt)).toBeGreaterThanOrEqual(60_000);
    presenceExpect(sim.count).toBe(requestCount + 1);
    const returned = await roster("Agent", "A9 第一次请求后角色重新入场");
    presenceExpect(returned.at).toBeGreaterThanOrEqual(Date.parse(resume.reply.startedAt));
    const tileOf = (pos: PresenceTile) => ({ x: Math.floor(pos.x), y: Math.floor(pos.y) });
    const savedTile = tileOf(saved);
    presenceExpect(tileOf(returned.peer!.pos)).toEqual(savedTile);
    await presenceExpect(banner).toHaveCount(0, { timeout: stepTimeout });
    const agent = await observeAgent();
    presenceExpect(tileOf(agent.position)).toEqual(savedTile);
    log("A9 恢复位置核对", { returnedAt: returned.at, previousPosition: saved, resumedPosition: returned.peer?.pos });
    await screenshot(page, "a9-agent-back");
  });

  presenceTest.afterEach(async ({}, info) => {
    if (!directory) return;
    log("场景结果", { title: info.title, status: info.status, durationMs: info.duration, errors: info.errors.map(e => e.message) });
    if (info.status === info.expectedStatus) return;
    await Promise.allSettled([
      world && !world.page.isClosed() ? screenshot(world.page, "failed-h1") : Promise.resolve(),
      observer && !observer.page.isClosed() ? screenshot(observer.page, "failed-h2") : Promise.resolve(),
    ]);
  });
});
