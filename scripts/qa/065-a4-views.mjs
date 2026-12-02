import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const { chromium, expect } = require("@playwright/test");
const [, , origin, evidenceDirectory, round = "r1"] = process.argv;
if (!origin || !evidenceDirectory || !["r1", "r2"].includes(round)) {
  throw new Error("Usage: node scripts/qa/065-a4-views.mjs <LAN server URL> <evidence directory> [r1|r2]");
}
const confirmFixes = round === "r2";

// A closed game tab keeps its avatar in the world briefly. Give each width its own tiles.
const cases = [
  { viewport: { width: 1440, height: 900 }, canvasCenter: { x: 61, y: 35 } },
  { viewport: { width: 1366, height: 768 }, canvasCenter: { x: 61, y: 43 } },
  { viewport: { width: 390, height: 844 }, canvasCenter: { x: 60, y: 52 } },
];
const csrf = { "X-AHC-CSRF": "1" };
const sampleMessages = [
  "我在礼堂东门，待会儿一起看地图吧。",
  "好，先记下集合位置。可以在世界里打开聊天，也能在社交主页继续聊。",
  "我把名片换成园丁了。下次在长廊遇到我，点角色就能看见。",
  "收到。我们沿着礼堂外的小路走，看到路口再停。",
];

async function api(context, path, data, method = data ? "POST" : "GET") {
  const endpoint = "/api/v1/" + path;
  const response = await context.request.fetch(endpoint, { method, data, headers: csrf });
  const raw = await response.text();
  assert.equal(response.status(), 200, method + " " + endpoint + " " + raw);
  return JSON.parse(raw);
}

async function player(browser, viewport, prefix, name, sprite) {
  const mobile = viewport.width < 500;
  const context = await browser.newContext({
    baseURL: origin, viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1,
    locale: "zh-CN",
  });
  const handle = "view" + prefix + randomUUID().replaceAll("-", "").slice(0, 8);
  const actor = await api(context, "identity/register", {
    handle, email: handle + "@example.invalid", password: randomUUID(),
  });
  await api(context, "profile/card", {
    displayName: name, sprite, tags: ["探索", "聊天", "礼堂"], bio: "在礼堂和长廊之间散步。欢迎一起读地图，聊一聊路上见过的风景。",
  }, "PUT");
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  return { context, page, account: actor.account.id, name };
}

async function openWorld(person, tile) {
  const { page, context } = person;
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 12000 });
  const teleported = await api(context, "world/teleport", { target: tile });
  assert.deepEqual(teleported.avatar.tile, tile);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 12000 });
  await expect(page.getByTestId("minimap-coords")).toHaveText(`(${tile.x}, ${tile.y})`);
  await expect(page.getByTestId("world-canvas")).toBeVisible();
}

async function seedChat(main, friend) {
  await api(main.context, "social/friend/acquaint", { to: friend.account, key: randomUUID() });
  const accepted = await api(friend.context, "social/friend/respond", {
    from: main.account, subject: { kind: "Acquaint" }, accept: true,
  });
  const room = accepted.friends.find(entry => entry.other === main.account).conversation;
  for (const [i, body] of sampleMessages.entries()) {
    await api(i % 2 ? main.context : friend.context, "chat/send", { conversation: room, key: randomUUID(), body });
  }
  return room;
}

async function layout(page, surfaces) {
  return page.evaluate((selectors) => {
    const round = (value) => Math.round(value * 10) / 10;
    function describe(element) {
      const { x, y, width, height } = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const label = element.getAttribute("aria-label") || element.getAttribute("title") || element.textContent.trim();
      const hits = [0.15, 0.5, 0.85].flatMap(fx => [0.2, 0.5, 0.8].map(fy => {
        const at = document.elementFromPoint(x + width * fx, y + height * fy);
        return element.contains(at) ? null : at?.closest("[data-testid]")?.getAttribute("data-testid") ?? at?.tagName ?? "outside viewport";
      }));
      return {
        name: (element.getAttribute("data-testid") || label || element.tagName).slice(0, 70),
        text: label.slice(0, 70),
        bounds: [x, y, width, height].map(round),
        scroll: [element.clientWidth, element.scrollWidth, element.scrollLeft,
          element.clientHeight, element.scrollHeight, element.scrollTop],
        style: [style.overflowX, style.overflowY, style.touchAction],
        hidden: width === 0 || height === 0,
        disabled: element.matches(":disabled"),
        hits,
      };
    }
    return {
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      root: [document.documentElement.clientWidth, document.documentElement.scrollWidth, document.documentElement.clientHeight, document.documentElement.scrollHeight],
      screen: selectors.flatMap(selector => [...document.querySelectorAll(selector)].map(element => ({
        selector, ...describe(element),
        actions: [...element.querySelectorAll("button, a, input, textarea, summary")]
          .filter(control => control.getClientRects().length > 0).map(describe),
      }))),
    };
  }, surfaces);
}

async function panMap(page, mobile) {
  const map = page.getByTestId("big-map");
  const viewport = page.getByTestId("big-map-viewport");
  const bounds = await viewport.boundingBox();
  const scroll = () => viewport.evaluate(el => [el.scrollLeft, el.scrollTop]);
  const before = await scroll();
  const x = Math.round(bounds.x + bounds.width * 0.58);
  const y = Math.round(bounds.y + bounds.height * 0.42);
  const dx = Math.round(Math.min(145, bounds.width * 0.30));
  const dy = Math.round(Math.min(100, bounds.height * 0.18));
  let finger = null;
  const selected = () => map.getByTestId("selected-label").innerText();
  const selectedBefore = await selected();
  if (mobile) {
    await viewport.evaluate(element => {
      window.ahc065PanEvents = [];
      for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "click"]) {
        element.addEventListener(type, event => window.ahc065PanEvents.push({
          type: event.type, pointerType: event.pointerType, trusted: event.isTrusted,
        }), { passive: true });
      }
    });
    const cdp = await page.context().newCDPSession(page);
    const sendTouch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    await sendTouch("touchStart", [{ x, y }]);
    for (let step = 1; step <= 8; step++) {
      const ratio = step / 8;
      await sendTouch("touchMove", [{ x: Math.round(x - dx * ratio), y: Math.round(y - dy * ratio) }]);
    }
    await sendTouch("touchEnd", []);
    await cdp.detach();
    finger = { after: await scroll(), selected: await selected(), events: await page.evaluate(() => window.ahc065PanEvents) };
  }
  let mouse = null;
  if (!finger || finger.after.every((position, index) => position === before[index])) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - dx, y - dy, { steps: 8 });
    await page.mouse.up();
    mouse = { after: await scroll(), selected: await selected() };
  }
  assert((mouse ?? finger).after.some((position, index) => position !== before[index]), "Unable to capture a panned map");
  return { input: { x, y, dx, dy }, before, selectedBefore, finger, mouse };
}

async function pointAtAvatar(page, dx, dy) {
  return page.getByTestId("world-canvas").evaluate((canvas, delta) => {
    const r = canvas.getBoundingClientRect();
    const fitted = Math.min(r.width / 25, r.height / 15);
    const pixels = r.height > r.width * 1.1 ? Math.max(fitted, r.width / 13) : fitted;
    const x = r.left + r.width / 2 + delta.dx * pixels;
    const y = r.top + r.height / 2 + delta.dy * pixels;
    return { x, y, pixels, target: document.elementFromPoint(x, y)?.getAttribute("data-testid") };
  }, { dx, dy });
}

const selector = (id) => `[data-testid="${id}"]`;
const write = (file, value) => writeFile(resolve(evidenceDirectory, file), JSON.stringify(value, null, 2) + "\n");
const nav = 'nav[aria-label="主导航"]';

function intersection([ax, ay, aw, ah], [bx, by, bw, bh]) {
  return [
    Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx)),
    Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by)),
  ].map(value => Math.round(value * 10) / 10);
}

async function tapCoordinate(page, control) {
  const target = await control.evaluate(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const point = [x + width / 2, y + height / 2];
    const tapRecord = "ahc065-a4-tap";
    sessionStorage.removeItem(tapRecord);
    element.addEventListener("click", event => {
      sessionStorage.setItem(tapRecord, JSON.stringify({
        trusted: event.isTrusted, pointer: event.pointerType,
      }));
    }, { once: true });
    const actual = document.elementFromPoint(...point);
    return { bounds: [x, y, width, height], point, hit: element.contains(actual), viewport: [innerWidth, innerHeight] };
  });
  const [x, y, width, height] = target.bounds;
  assert(x >= 0 && y >= 0 && x + width <= target.viewport[0] && y + height <= target.viewport[1], JSON.stringify(target));
  assert(target.hit, JSON.stringify(target));
  await page.touchscreen.tap(...target.point);
  const event = await page.evaluate(() => JSON.parse(sessionStorage.getItem("ahc065-a4-tap")));
  assert.deepEqual(event, { trusted: true, pointer: "touch" });
  return { ...target, event };
}

async function seeMobileNavigation(page, checks) {
  await page.goto("/home");
  await expect(page.getByTestId("home-page")).toBeVisible();
  const navigation = page.getByRole("navigation", { name: "主导航" });
  const get = id => navigation.getByTestId(id);
  const link = name => navigation.getByRole("link", { name, exact: true });
  const invite = get("invite-friend");
  await expect(invite).toHaveCount(1);

  async function check(name, control, observe) {
    await expect(invite).toHaveCount(1);
    const [before] = (await layout(page, [nav])).screen;
    assert.deepEqual(before.scroll.slice(0, 3), [390, 390, 0], name);
    assert.equal(before.actions.length, 8, name);
    assert(before.actions.every(action => action.hits.every(hit => hit === null)), name + " has hidden navigation actions");
    const input = await tapCoordinate(page, control);
    await observe();
    const [after] = (await layout(page, [nav])).screen;
    if (after) assert.deepEqual(after.scroll.slice(0, 3), [390, 390, 0], name);
    checks.push({ name, input, before, after: after ?? null, path: new URL(page.url()).pathname });
  }

  await check("通讯录", get("home-nav-contacts"), () => expect(page.getByTestId("chat-contacts-view")).toBeVisible());
  await check("请求", get("home-nav-requests"), () => expect(page.getByTestId("requests-view")).toBeVisible());
  await check("消息", get("home-nav-list"), () => expect(page.getByRole("navigation", { name: "聊天会话" })).toBeVisible());
  await check("我的 Agent", link("我的 Agent"), () => expect(page.getByTestId("agent-status")).toBeVisible());
  await check("我的名片", link("我的名片"), () => expect(page.getByTestId("card-display-name")).toBeVisible());
  await check("用户列表", link("用户列表"), () => expect(page.getByTestId("directory-card").first()).toBeVisible());
  const panel = page.getByTestId("invite-panel");
  await check("邀请朋友", invite, () => expect(panel).toBeVisible());
  const copy = panel.getByTestId("invite-copy").first();
  const input = await tapCoordinate(page, copy);
  await expect(copy).toHaveText("已复制");
  checks.push({ name: "复制邀请地址", input, text: await copy.innerText() });
  await tapCoordinate(page, invite);
  await expect(panel).toBeHidden();
  await check("返回世界", get("home-enter-world"), () => expect(page.getByTestId("connection-state")).toHaveText("已连接"));
  await expect(page).toHaveURL(origin + "/");
}

async function captureViewport(browser, { viewport, canvasCenter }) {
  const tag = viewport.width + "x" + viewport.height;
  const mobile = viewport.width < 500;
  const main = await player(browser, viewport, "a", "星灯旅行者", "Scholar");
  const friend = await player(browser, { width: 960, height: 600 }, "b", "长廊园丁", "Gardener");
  const requester = await player(browser, { width: 960, height: 600 }, "c", "礼堂向导", "Runner");
  const { page } = main;
  const states = {};
  const probes = {};
  const faults = [];
  const run = async (name, action) => {
    try { await action(); }
    catch (failure) { faults.push({ name, error: String(failure) }); }
  };
  const capture = async (name, ...surfaces) => {
    await page.evaluate(() => document.fonts.ready);
    const filename = `${round}-a4-${tag}-${name}.png`;
    states[name] = { filename, ...await layout(page, surfaces) };
    const bytes = await page.screenshot({ path: resolve(evidenceDirectory, filename), animations: "disabled" });
    states[name].bytes = bytes.length;
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [viewport.width, viewport.height], filename);
    assert(bytes.length < 1_000_000, filename + " exceeds 1 MB");
    if (confirmFixes) assert.equal(states[name].root[0], states[name].root[1], filename + " has document overflow");
    console.log(tag + " " + name + " " + bytes.length + " bytes");
  };
  const dock = page.getByTestId("chat-dock");
  const chat = page.getByTestId("chat-toggle");
  const contacts = selector("chat-contacts-view");
  const thread = '[aria-label="聊天记录"]';
  const listing = 'nav[aria-label="聊天会话"]';
  const getRoom = (room) => page.locator(`[data-testid="conversation-item"][data-conversation="${room}"]`);
  const seeMessages = async () => {
    for (const message of sampleMessages) {
      await expect(page.getByTestId("message-body").filter({ hasText: message })).toBeVisible();
    }
  };
  const tap = (locator) => mobile ? locator.tap({ timeout: 2500 }) : locator.click({ timeout: 2500 });
  const openDock = async () => {
    if (await dock.getAttribute("data-expanded") !== "true") await tap(chat);
    await expect(dock).toHaveAttribute("data-expanded", "true");
  };
  const closeDock = async () => {
    if (await dock.getAttribute("data-expanded") === "true") await tap(page.getByRole("button", { name: "收起聊天" }));
    await expect(dock).toHaveAttribute("data-expanded", "false");
  };
  const probeContactClick = async () => {
    const row = page.locator(`[data-testid="friend-row"][data-account="${friend.account}"]`);
    const button = row.getByRole("button").first();
    const result = { target: await button.innerText(), before: await layout(page, [contacts, thread, listing]) };
    await tap(button);
    result.after = await layout(page, [contacts, thread, listing]);
    return result;
  };

  try {
    await openWorld(main, canvasCenter);
    await openWorld(friend, { x: canvasCenter.x + 2, y: canvasCenter.y });
    await openWorld(requester, { x: canvasCenter.x, y: canvasCenter.y + 2 });
    await expect(page.locator(`[data-testid="visible-avatar"][data-account="${friend.account}"]`)).toHaveCount(1);
    const room = await seedChat(main, friend);
    const inbox = await api(main.context, "chat/inbox");
    assert(inbox.some(entry => entry.conversation === room), "Private thread was not returned by the real inbox");
    // Read the fixture through the same initial load a returning player sees.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 12000 });
    await expect(page.getByTestId("world-canvas")).toBeVisible();
    await expect(page.locator(`[data-testid="visible-avatar"][data-account="${friend.account}"]`)).toHaveCount(1);
    await closeDock();
    await capture("world-collapsed", selector("action-bar"), selector("chat-dock"), selector("minimap"), selector("world-status"), selector("player-card"));

    await run("world expanded", async () => {
      await openDock();
      await expect(getRoom(room)).toBeVisible({ timeout: 12000 });
      await tap(getRoom(room));
      await seeMessages();
      await capture("world-expanded", selector("chat-dock"), thread, selector("world-canvas"), ...(mobile ? [] : [selector("action-bar"), selector("player-card")]));
      await tap(page.getByTestId("chat-back"));
      await closeDock();
    });

    await run("big map", async () => {
      await tap(page.getByRole("button", { name: /^穿越/ }));
      const map = page.getByRole("dialog", { name: "大地图" });
      await expect(map).toContainText("缩放 1.00×");
      await expect(page.getByTestId("big-map-canvas")).toBeVisible();
      const vp = selector("big-map-viewport");
      const surface = selector("big-map-surface");
      const sections = ['[role="dialog"][aria-label="大地图"]', vp, surface];
      await capture("big-map-1x", ...sections);
      for (let i = 0; i < 5; i++) await tap(map.getByRole("button", { name: "放大" }));
      probes.mapPan = await panMap(page, mobile);
      await capture("big-map-zoom-pan", ...sections);
      await tap(map.getByRole("button", { name: "关闭" }));
    });

    await run("player card", async () => {
      const point = await pointAtAvatar(page, 2, 0);
      probes.avatarPoint = point;
      if (mobile) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      const popover = page.getByTestId("player-popover");
      await expect(popover).toHaveAttribute("data-account", friend.account);
      await expect(popover).toContainText(friend.name);
      await capture("player-card", selector("player-popover"), selector("action-bar"));
      if (mobile) await page.touchscreen.tap(18, 18);
      else await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);
      if (mobile) {
        const walk = await pointAtAvatar(page, -1, 0);
        const [response] = await Promise.all([
          page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/world/move-to", { timeout: 4500 }),
          page.touchscreen.tap(walk.x, walk.y),
        ]);
        probes.mobileWalk = { point: walk, status: response.status(), target: response.request().postDataJSON()?.target };
        assert.equal(response.status(), 200);
        await expect(page.getByTestId("minimap-coords")).toHaveText(`(${canvasCenter.x - 1}, ${canvasCenter.y})`);
      }
    });

    await run("contacts", async () => {
      await openDock();
      await tap(page.getByTestId("chat-contacts"));
      await expect(page.locator(contacts)).toContainText(friend.name);
      await capture("contacts", selector("chat-dock"), contacts);
      probes.worldContactClick = await probeContactClick();
      if (confirmFixes) await expect(page.locator(contacts)).toHaveCount(0);
      else if (await page.locator(contacts).count()) await tap(page.getByTestId("chat-contacts"));
      await seeMessages();
      probes.worldContactClick.messageCount = await page.getByTestId("message-body").count();
      await closeDock();
    });

    await run("request and incoming notification", async () => {
      await api(requester.context, "social/friend/acquaint", { to: main.account, key: randomUUID() });
      const toast = page.locator(`[data-testid="invitation-prompt"][data-from="${requester.account}"]`);
      await expect(toast).toBeVisible();
      probes.requestToastOnWorld = await layout(page, [selector("player-card"), selector("invitation-prompt")]);
      if (confirmFixes) {
        const [hud, notice] = probes.requestToastOnWorld.screen;
        const overlap = intersection(hud.bounds, notice.bounds);
        probes.requestToastOnWorld.overlap = overlap;
        assert(overlap[0] * overlap[1] === 0, "Invitation covers own HUD: " + overlap.join(" × "));
        assert(hud.hits.every(hit => hit === null), "Own HUD points were covered");
        assert(notice.hits.every(hit => hit === null), "Invitation points were covered");
      }
      await openDock();
      await tap(page.getByTestId("chat-requests-tab"));
      const row = page.locator(`[data-testid="request-item"][data-from="${requester.account}"]`);
      await expect(row).toContainText(requester.name);
      await capture("requests", selector("chat-dock"), selector("requests-view"), selector("invitation-prompt"));
      await closeDock();
    });

    await run("draw circle", async () => {
      await tap(page.getByTestId("circle-draw"));
      await page.getByTestId("circle-name-input").fill("礼堂地图散步");
      await expect(page.getByTestId("circle-draw-confirm")).toBeEnabled();
      await capture("circle-dialog", selector("circle-draw-dialog"));
      await tap(page.getByTestId("circle-draw-cancel"));
    });

    await run("home direct message", async () => {
      await page.goto("/home");
      await expect(page.getByTestId("home-page")).toBeVisible();
      await tap(page.getByTestId("home-nav-list"));
      await tap(getRoom(room));
      await seeMessages();
      if (mobile) await expect(page.getByLabel("聊天会话")).toBeHidden();
      else await expect(page.getByLabel("聊天会话")).toBeVisible();
      await capture("home-direct", nav, selector("home-page"), listing, thread);
      await page.reload();
      await tap(page.getByTestId("home-nav-contacts"));
      await expect(page.locator(contacts)).toContainText(friend.name);
      probes.homeContactClick = await probeContactClick();
      if (confirmFixes) await expect(page.locator(contacts)).toHaveCount(0);
      else if (await page.locator(contacts).count()) await tap(page.getByTestId("home-nav-list"));
      await seeMessages();
      probes.homeContactClick.messageCount = await page.getByTestId("message-body").count();
    });

    await run("invite friend", async () => {
      const invite = page.getByTestId("invite-friend");
      probes.invite = { available: await invite.count(), before: await layout(page, [nav]) };
      if (!probes.invite.available) return;
      const inviteElement = await invite.boundingBox();
      probes.invite.trigger = inviteElement;
      await tap(invite);
      const panel = page.getByTestId("invite-panel");
      await expect(panel).toBeVisible();
      probes.invite.open = await layout(page, [nav, selector("invite-panel")]);
      const copy = panel.getByTestId("invite-copy").first();
      await tap(copy);
      probes.invite.buttonAfterClick = await copy.innerText();
      probes.invite.afterClick = await layout(page, [selector("invite-panel")]);
    });

    await run("edit card", async () => {
      await page.goto("/me/card");
      await expect(page.getByTestId("card-display-name")).toHaveValue(main.name);
      await expect(page.getByRole("complementary", { name: "名片预览" })).toContainText(main.name);
      await capture("me-card", nav, "main", "form");
    });

    await run("agent", async () => {
      await page.goto("/me/agent");
      await expect(page.getByTestId("agent-status")).toHaveAttribute("data-paired", "false");
      await expect(page.getByTestId("agent-generate")).toBeVisible();
      await capture("me-agent", nav, "main", ".agent-status-box");
    });

    await run("people", async () => {
      await page.goto("/people");
      const directory = page.getByRole("list", { name: "玩家名片" });
      await expect(directory).toHaveAttribute("aria-busy", "false");
      await expect(page.getByTestId("directory-card").first()).toBeVisible();
      await capture("people", nav, "main", '[aria-label="玩家名片"]', '[aria-label="用户列表分页"]');
    });

    if (confirmFixes && mobile) {
      probes.mobileNavigation = [];
      await run("mobile navigation taps", () => seeMobileNavigation(page, probes.mobileNavigation));
    }
    if (confirmFixes && viewport.width === 1440) {
      await run("card name refresh across world and chat", async () => {
        const newName = "星灯守望者";
        const documentStart = await page.evaluate(() => performance.timeOrigin);
        await tap(page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "我的名片", exact: true }));
        const field = page.getByTestId("card-display-name");
        await expect(field).toHaveValue(main.name);
        await field.fill(newName);
        const [saved] = await Promise.all([
          page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/profile/card" && reply.request().method() === "PUT"),
          tap(page.getByTestId("card-save")),
        ]);
        assert.equal(saved.status(), 200);
        await expect(page.getByTestId("card-saved")).toBeVisible();
        await tap(page.getByTestId("home-enter-world"));
        const hudName = page.getByTestId("player-card").getByText(newName, { exact: true });
        await expect(hudName).toBeVisible();
        await openDock();
        await tap(getRoom(room));
        const oldMessage = page.getByTestId("message").filter({ hasText: sampleMessages[1] });
        const author = oldMessage.getByTestId("message-author");
        await expect(author).toHaveText(newName);
        const documentAfter = await page.evaluate(() => performance.timeOrigin);
        assert.equal(documentAfter, documentStart, "The browser reloaded during the rename probe");
        probes.renamedCard = { previous: main.name, current: newName, saveStatus: saved.status(),
          hud: await hudName.innerText(), author: await author.innerText(), body: sampleMessages[1], documentStart, documentAfter };
      });
    }
  } catch (failure) {
    faults.push({ name: "setup", error: String(failure) });
  } finally {
    await write(`${round}-a4-${tag}-layout.json`, { origin, browser: browser.version(), viewport, states, probes, faults });
    await Promise.all([main.context.close(), friend.context.close(), requester.context.close()]);
  }
  return { tag, screenshots: Object.keys(states).length, faults };
}

await mkdir(evidenceDirectory, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  const summaries = [];
  for (const scenario of cases) {
    summaries.push(await captureViewport(browser, scenario));
  }
  await write(`${round}-a4-run.json`, { origin, browser: browser.version(), summaries });
  for (const summary of summaries) console.log(JSON.stringify(summary));
  if (summaries.some(result => result.screenshots !== 12 || result.faults.length > 0)) process.exitCode = 1;
} finally {
  await browser.close();
}
