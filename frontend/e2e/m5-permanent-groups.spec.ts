import { expect, test, type Locator, type Page, type Request, type Response, type TestInfo } from "@playwright/test";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../../agent-skill/ahc.mjs", import.meta.url));
const exec = promisify(execFile);
const dayMs = 24 * 60 * 60 * 1000;

test.use({ channel: "chromium", headless: true, trace: "off", video: "off", screenshot: "off" });

type Tile = { x: number; y: number };
type Player = { role: string; handle: string; id: string; page: Page };
type Circle = { id: string; conversation: string; center: Tile; creator: string; phase: { kind: string }; members: string[] };
type Group = {
  id: string; conversation: string; name: string; owner: string; members: string[];
  phase: { kind: "Voting"; deadline: string; needed: number } | { kind: "Active" };
};
type Invitation = { from: string; to: string; subject: { kind: string; group?: string }; expiresAt?: string };
type InboxEntry = { conversation: string; channel: { kind: string; group?: string } };
type Message = { body: string; conversation: string; author: { kind: string; id?: string; via?: string } };
type Transport = { step: string; method: "product UI" | "product UI missing" | "browser fetch (A3 backend)"; detail?: string };

// This uses the browser's same-origin request stack and the registered human session cookie.
// It is a backend check, and is recorded separately from each product UI action.
async function browserFetch<T>(page: Page, path: string, data?: object, status = 200): Promise<T> {
  const response = await page.evaluate(async ({ path, data }) => {
    const response = await fetch("/api/v1/" + path, data === undefined ? { credentials: "same-origin" } : {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-AHC-CSRF": "1" },
      body: JSON.stringify(data),
    });
    return { status: response.status, body: await response.text() };
  }, { path, data });
  expect(response.status, `${path}: ${response.body}`).toBe(status);
  return JSON.parse(response.body) as T;
}

function postsTo(request: Request, path: string) {
  return request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/" + path;
}

async function uiResult<T>(response: Response, path: string): Promise<T> {
  expect(response.status(), path).toBe(200);
  return response.json() as Promise<T>;
}

async function uiPost<T>(page: Page, path: string, click: () => Promise<void>): Promise<T> {
  const [response] = await Promise.all([page.waitForResponse(r => postsTo(r.request(), path)), click()]);
  return uiResult<T>(response, path);
}

// A missing request after a visible click distinguishes an unwired control from a failed HTTP action.
// After the click emits a request, its response is required and a fallback must not repeat the write.
async function tryUiPost<T>(page: Page, path: string, click: () => Promise<void>): Promise<T | null> {
  const sent = page.waitForRequest(r => postsTo(r, path), { timeout: 3500 }).catch(error => {
    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
    return null;
  });
  await click();
  const request = await sent;
  if (request === null) return null;
  const response = await request.response();
  if (!response) throw new Error(`${path} was sent by the product UI without an HTTP response`);
  return uiResult<T>(response, path);
}

async function register(page: Page, role: string, idSuffix: string): Promise<Player> {
  const handle = `grp_${role.toLowerCase()}_${idSuffix}`;
  await page.goto("/register");
  await page.getByTestId("auth-email").fill(handle + "@example.invalid");
  await page.getByTestId("auth-handle").fill(handle);
  await page.getByTestId("auth-password").fill(randomUUID());
  const actor = await uiPost<{ account: { id: string } }>(page, "identity/register", () => page.getByTestId("auth-submit").click());
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  return { role, handle, id: actor.account.id, page };
}

async function openDock(page: Page) {
  const toggle = page.getByTestId("chat-toggle");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
}

async function openList(page: Page) {
  await openDock(page);
  for (const id of ["chat-requests-tab", "chat-contacts"]) {
    const tab = page.getByTestId(id);
    if (await tab.getAttribute("aria-pressed") === "true") await tab.click();
  }
  const back = page.getByTestId("chat-back");
  if (await back.isVisible()) await back.click();
}

function circleRow(page: Page, circle: Circle) {
  return page.locator(`[data-testid="circle-row"][data-circle="${circle.id}"]`);
}

async function appears(locator: Locator, timeout: number) {
  try {
    await locator.waitFor({ state: "visible", timeout });
    return true;
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
    return false;
  }
}

async function createCircle(owner: Player, invitees: Player[], suffix: string): Promise<Circle> {
  const { page } = owner;
  await page.getByTestId("circle-draw").click();
  await page.getByTestId("circle-name-input").fill(`四人圈${suffix}`);
  const circle = await uiPost<Circle>(page, "social/circle/create", () => page.getByTestId("circle-draw-confirm").click());
  expect(circle.creator).toBe(owner.id);
  expect(circle.phase.kind).toBe("Proposed");
  for (const member of invitees) {
    const invitation = member.page.locator(`[data-testid="invitation-prompt"][data-subject="ToCircle"][data-circle="${circle.id}"]`);
    await uiPost<Circle>(member.page, "social/circle/respond", () => invitation.getByTestId("invitation-accept").click());
  }
  const info = await browserFetch<{ rules: { formingSec: number; settleQuorum: number } }>(page, "world/info");
  expect(info.rules.settleQuorum).toBe(3);
  await openDock(page);
  await page.getByTestId("chat-contacts").click();
  await expect(circleRow(page, circle)).toHaveAttribute("data-phase", "Settled", { timeout: (info.rules.formingSec + 20) * 1000 });
  const relations = await browserFetch<{ circles: Circle[] }>(page, "social/relations");
  const settled = relations.circles.find(candidate => candidate.id === circle.id);
  expect(settled).toMatchObject({ phase: { kind: "Settled" } });
  expect(settled?.members.slice().sort()).toEqual([owner, ...invitees].map(member => member.id).sort());
  return settled!;
}

async function pendingGroup(player: Player, id: string) {
  const { pending } = await browserFetch<{ pending: Invitation[] }>(player.page, "social/requests");
  return pending.find(invite => invite.subject.kind === "ToGroup" && invite.subject.group === id);
}

const getGroup = async ({ page }: Player, id: string) =>
  (await browserFetch<{ groups: Group[] }>(page, "social/relations")).groups.find(group => group.id === id);
const getInbox = ({ page }: Player) => browserFetch<InboxEntry[]>(page, "chat/inbox");
const history = ({ page }: Player, conversation: string) => browserFetch<Message[]>(page, `chat/history?conversation=${conversation}`);

function systemMessage(messages: Message[], pattern: RegExp) {
  expect(messages).toContainEqual(expect.objectContaining({ body: expect.stringMatching(pattern), author: { kind: "System" } }));
}

function recordMissingUi(evidence: Transport[], step: string, detail: string, requireUi = false) {
  evidence.push({ step, method: requireUi ? "product UI missing" : "browser fetch (A3 backend)", detail });
  if (requireUi) throw new Error(`${step}：${detail}`);
}

async function saveGroup(owner: Player, circle: Circle, name: string, evidence: Transport[]): Promise<Group> {
  const { page } = owner;
  const step = `圈主发起 ${name}`;
  const path = "social/circle/save-as-group";
  await openDock(page);
  const contacts = page.getByTestId("chat-contacts");
  if (await contacts.getAttribute("aria-pressed") !== "true") await contacts.click();
  const row = circleRow(page, circle);
  const menu = row.getByTestId("circle-menu");
  if (await menu.getAttribute("aria-expanded") !== "true") await menu.click();
  const button = row.getByTestId("circle-save-as-group");
  let detail = "黄圈的圈主操作中没有保存为永久群入口";
  if (await appears(button, 2000)) {
    await button.click();
    await row.getByTestId("circle-group-name").fill(name);
    const group = await tryUiPost<Group>(page, path, () => row.getByTestId("circle-group-confirm").click());
    if (group) {
      evidence.push({ step, method: "product UI" });
      return group;
    }
    detail = "点击保存为永久群后未发出请求";
  }
  recordMissingUi(evidence, step, detail);
  return browserFetch<Group>(page, path, { circle: circle.id, name });
}

async function vote(player: Player, group: Group, owner: Player, accept: boolean, evidence: Transport[], requireUi = false) {
  const { page } = player;
  const step = `${player.role} ${accept ? "加入" : "不加入"} ${group.name}`;
  const path = "social/group/respond";
  await openDock(page);
  const tab = page.getByTestId("chat-requests-tab");
  if (await tab.getAttribute("aria-pressed") !== "true") await tab.click();
  const row = page.locator(`[data-testid="request-item"][data-subject="ToGroup"][data-from="${owner.id}"]`);
  await expect(page.getByTestId("requests-view")).toBeVisible();
  const button = row.getByTestId(accept ? "request-accept" : "request-decline");
  const buttonVisible = await appears(button, 5000);
  if (buttonVisible) {
    await expect(button).toHaveText(accept ? "加入" : "不加入");
    const result = await tryUiPost<Group>(page, path, () => button.click());
    if (result) {
      evidence.push({ step, method: "product UI" });
      return result;
    }
  }
  const detail = buttonVisible ? "群请求按钮未发出回应请求" : "请求收件箱没有群表决按钮";
  recordMissingUi(evidence, step, detail, requireUi);
  expect(await pendingGroup(player, group.id), "The UI action must leave the invitation untouched before using fetch").toBeDefined();
  return browserFetch<Group>(page, path, { group: group.id, accept });
}

async function sendMessage(player: Player, group: Group, evidence: Transport[]) {
  const { page } = player;
  const step = `${player.role} 在原圈外群聊发言`;
  const body = `群聊异地发言 ${player.role}`;
  await openList(page);
  const item = page.locator(`[data-testid="conversation-item"][data-channel="InGroup"][data-conversation="${group.conversation}"]`);
  const input = page.getByTestId("chat-input");
  let detail = "会话列表没有新群";
  // The application polls the inbox. Wait for its next refresh before classifying the group row.
  if (await appears(item, 6500)) {
    await item.click();
    await expect(input).toBeVisible();
    if (await input.isEnabled()) {
      await input.fill(body);
      const message = await uiPost<Message>(page, "chat/send", () => page.getByTestId("chat-send").click());
      await expect(page.getByTestId("message").filter({ hasText: body }).getByTestId("message-label")).toHaveText("人类");
      evidence.push({ step, method: "product UI" });
      return message;
    }
    detail = "新群会话存在，群聊输入被禁用";
    const explanation = page.getByTestId("chat-readonly");
    if (await explanation.isVisible()) detail += `（${(await explanation.innerText()).trim()}）`;
  }
  recordMissingUi(evidence, step, detail);
  return browserFetch<Message>(page, "chat/send", { conversation: group.conversation, body, key: randomUUID() });
}

async function pairCli(player: Player, baseURL: string, home: string) {
  const { page } = player;
  async function ahc(...args: string[]) {
    const pairing = args[0] === "pair";
    try {
      const result = await exec(process.execPath, [cli, ...args], {
        env: { ...process.env, AHC_HOME: home }, encoding: "utf8", windowsHide: true, timeout: 25_000,
      });
      return { code: 0, stdout: pairing ? "" : result.stdout.trim(), stderr: pairing ? "" : result.stderr.trim() };
    } catch (error) {
      const result = error as { code?: number | string; stderr?: string; stdout?: string };
      // Pairing codes are credentials, including when printed by an error.
      return { code: result.code, stdout: pairing ? "" : (result.stdout ?? "").trim(), stderr: pairing ? "" : (result.stderr ?? "").trim() };
    }
  }
  await page.goto("/me/agent");
  const pairing = await uiPost<{ code: string }>(page, "identity/pairing-code", () => page.getByTestId("agent-generate").click());
  expect((await ahc("pair", pairing.code, "--server", baseURL)).code).toBe(0);
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接");
  return ahc;
}

async function attachEvidence(info: TestInfo, evidence: Transport[]) {
  for (const action of evidence) console.log(`058 ${action.step} | ${action.method}${action.detail ? " | " + action.detail : ""}`);
  const evidenceFile = info.outputPath("group-action-transport.json");
  await writeFile(evidenceFile, JSON.stringify(evidence, null, 2), "utf8");
  await info.attach("group-action-transport", { path: evidenceFile, contentType: "application/json" });
}

test("058 A3/A4 · 四人黄圈表决、异地群聊、人数不足作废和 Agent 被拒", async ({ browser, baseURL }, info) => {
  test.setTimeout(245_000);
  if (!baseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname)) {
    throw new Error("058 requires the dedicated local frontend and real backend");
  }
  console.log(`058 Chromium ${browser.version()}, headless, four independent browser contexts`);
  console.log("058 mode | A3 real backend integration | A4 owner response requires product UI");
  const newContext = () => browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const contexts = await Promise.all([newContext(), newContext(), newContext(), newContext()]);
  const homeRoot = resolve(tmpdir());
  const home = await mkdtemp(join(homeRoot, "ahc-058-"));
  const evidence: Transport[] = [];

  try {
    const suffix = randomUUID().slice(0, 7);
    const registerIn = async (context: typeof contexts[number], role: string) => register(await context.newPage(), role, suffix);
    const a = await registerIn(contexts[0], "A");
    const b = await registerIn(contexts[1], "B");
    const c = await registerIn(contexts[2], "C");
    const d = await registerIn(contexts[3], "D");
    const players = [a, b, c, d];
    expect(new Set(players.map(player => player.id)).size).toBe(4);
    const circle = await test.step("四个独立人类会话在游戏里画圈、加入并等待黄圈", () => createCircle(a, [b, c, d], suffix));

    const openVote = async (name: string) => {
      const startedAt = Date.now();
      const group = await saveGroup(a, circle, name, evidence);
      expect(group).toMatchObject({ name, owner: a.id, members: [a.id], phase: { kind: "Voting", needed: 3 } });
      if (group.phase.kind !== "Voting") throw new Error("Expected a voting group");
      const deadline = Date.parse(group.phase.deadline);
      expect(deadline).toBeGreaterThanOrEqual(startedAt + dayMs - 2000);
      expect(deadline).toBeLessThanOrEqual(Date.now() + dayMs + 2000);
      expect(await pendingGroup(a, group.id)).toBeUndefined();
      for (const invitee of [b, c, d]) {
        expect(await pendingGroup(invitee, group.id)).toMatchObject({ from: a.id, to: invitee.id, expiresAt: group.phase.deadline });
        expect(await getInbox(invitee)).not.toContainEqual(expect.objectContaining({ conversation: group.conversation }));
      }
      systemMessage(await history(a, circle.conversation), /发起.*永久群.*24\s*小时/);
      return group;
    };

    const voided = await test.step("A3 · 仅一名受邀者接受，表决作废", async () => {
      const group = await openVote(`作废群${suffix}`);
      const accepted = await vote(b, group, a, true, evidence);
      expect(accepted).toMatchObject({ phase: { kind: "Voting" } });
      expect(accepted.members.slice().sort()).toEqual([a.id, b.id].sort());
      await vote(c, group, a, false, evidence);
      expect((await getGroup(a, group.id))?.phase.kind).toBe("Voting");
      await vote(d, group, a, false, evidence);
      for (const player of players) {
        expect(await pendingGroup(player, group.id)).toBeUndefined();
        expect(await getGroup(player, group.id)).toBeUndefined();
        expect(await getInbox(player)).not.toContainEqual(expect.objectContaining({ conversation: group.conversation }));
      }
      systemMessage(await history(a, circle.conversation), /人数不足.*未能成立/);
      console.log("058 A3 作废 | B 加入，C/D 不加入 | 总人数 2 | 四个会话均无待处理邀请、群关系和群会话 | 原圈有作废系统消息");
      return group.id;
    });

    const group = await test.step("A3 · 同一黄圈另发一次表决", () => openVote(`成立群${suffix}`));
    expect(group.id).not.toBe(voided);

    await test.step("A3 · 两人接受一人拒绝，三人异地发言", async () => {
      await vote(b, group, a, true, evidence);
      const beforeLast = await vote(c, group, a, true, evidence);
      const members = [a, b, c];
      const acceptedIds = members.map(player => player.id).sort();
      expect(beforeLast.members.slice().sort()).toEqual(acceptedIds);
      expect(beforeLast.phase.kind).toBe("Voting");
      expect(await pendingGroup(d, group.id)).toBeDefined();
      await vote(d, group, a, false, evidence);
      for (const member of members) {
        const active = await getGroup(member, group.id);
        expect(active).toMatchObject({ phase: { kind: "Active" } });
        expect(active?.members.slice().sort()).toEqual(acceptedIds);
        expect(await getInbox(member)).toContainEqual(expect.objectContaining({
          conversation: group.conversation, channel: { kind: "InGroup", group: group.id },
        }));
      }
      expect(await getGroup(d, group.id)).toBeUndefined();
      expect(await getInbox(d)).not.toContainEqual(expect.objectContaining({ conversation: group.conversation }));
      for (const player of players) expect(await pendingGroup(player, group.id)).toBeUndefined();
      const activeText = new RegExp(`永久群.*${group.name}.*成立`);
      systemMessage(await history(a, circle.conversation), activeText);
      systemMessage(await history(a, group.conversation), activeText);

      const info = await browserFetch<{ rules: { circleRadius: number; visionRadius: number } }>(a.page, "world/info");
      const locations = [
        { member: a, target: { x: 30, y: 35 } },
        { member: b, target: { x: 61, y: 55 } },
        { member: c, target: { x: 90, y: 55 } },
      ];
      const distance = (from: Tile, to: Tile) => Math.hypot(from.x - to.x, from.y - to.y);
      for (const [index, { member, target }] of locations.entries()) {
        const { page } = member;
        await page.getByTestId("minimap").getByRole("button").click();
        const map = page.getByTestId("big-map");
        await map.getByTestId("coord-x").fill(String(target.x));
        await map.getByTestId("coord-y").fill(String(target.y));
        await map.getByRole("button", { name: "定位", exact: true }).click();
        const moved = await uiPost<{ avatar: { accountId: string; tile: Tile } }>(page, "world/teleport", () => map.getByTestId("teleport-confirm").click());
        expect(moved.avatar).toMatchObject({ accountId: member.id, tile: target });
        expect(distance(moved.avatar.tile, circle.center)).toBeGreaterThan(info.rules.circleRadius);
        for (const previous of locations.slice(0, index)) expect(distance(target, previous.target)).toBeGreaterThan(info.rules.visionRadius);
        await expect(member.page.getByTestId("minimap-coords")).toHaveText(`(${target.x}, ${target.y})`);
        evidence.push({ step: `${member.role} 穿越到 (${target.x},${target.y})`, method: "product UI" });
      }
      const messages: Message[] = [];
      for (const member of members) {
        const message = await sendMessage(member, group, evidence);
        expect(message).toMatchObject({
          conversation: group.conversation, author: { kind: "Player", id: member.id, via: "Human" }, body: `群聊异地发言 ${member.role}`,
        });
        messages.push(message);
      }
      for (const member of members) expect(await history(member, group.conversation)).toEqual(expect.arrayContaining(messages));
      const coordinates = locations.map(({ target: { x, y } }) => `(${x},${y})`).join(" ");
      console.log(`058 A3 成立 | B/C 加入，D 不加入 | 三人 Active | A/B/C 均在原圈及彼此视野外 ${coordinates} | 每人读到三条 Human 消息`);
    });

    await test.step("A4 · 真 CLI 被拒，主人在收件箱点击加入", async () => {
      const ahc = await pairCli(b, baseURL, home);
      const group = await openVote(`本人表决${suffix}`);
      const before = await pendingGroup(b, group.id);
      expect(before).toBeDefined();
      const toggle = b.page.getByTestId("delegation-toggle");
      await uiPost(b.page, "world/delegation", () => toggle.click());
      const gate = await ahc("wait-gate", "--timeout", "12");
      expect(gate.code, gate.stderr).toBe(0);
      const ref = group.id.slice(0, 8);
      const look = await ahc("look", "--json");
      expect(look.code, look.stderr).toBe(0);
      const view = JSON.parse(look.stdout) as { invites: { kind: string; from: string; target?: string }[] };
      expect(view.invites).toContainEqual(expect.objectContaining({ kind: "ToGroup", from: a.handle, target: ref }));
      const denied = await ahc("answer", ref, "yes");
      expect(denied.code, [denied.stdout, denied.stderr].join("\n")).toBe(12);
      expect(JSON.parse(denied.stdout)).toMatchObject({ kind: "Forbidden", reason: "humanOnly" });
      expect(await pendingGroup(b, group.id)).toEqual(before);
      expect((await getGroup(a, group.id))?.members).toEqual([a.id]);
      console.log(`058 A4 | ahc look 看见 ToGroup [${ref}] | ahc answer 退出 ${denied.code} | stdout ${JSON.stringify(JSON.parse(denied.stdout))} | 拒绝后邀请与成员原样`);
      await uiPost(b.page, "world/delegation", () => toggle.click());
      const accepted = await vote(b, group, a, true, evidence, true);
      expect(accepted.phase.kind).toBe("Voting");
      expect(accepted.members.slice().sort()).toEqual([a.id, b.id].sort());
      expect((await getGroup(a, group.id))?.members.slice().sort()).toEqual([a.id, b.id].sort());
      expect(await pendingGroup(b, group.id)).toBeUndefined();
      console.log("058 A4 | B 在真实请求收件箱点击加入 | HTTP 200 | 圈主见到 B 加入，B 的邀请关闭");
    });
  } finally {
    try {
      await attachEvidence(info, evidence);
    } finally {
      await Promise.all(contexts.map(context => context.close()));
      // The freshly created CLI credential directory must resolve inside the system temp root.
      const resolvedHome = resolve(home);
      if (!resolvedHome.startsWith(homeRoot + sep + "ahc-058-")) throw new Error("Unexpected 058 CLI temp directory");
      await rm(resolvedHome, { recursive: true, force: true });
    }
  }
});
