import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { CardFace } from "../src/infrastructure/contract";

test.use({ browserName: "chromium", viewport: { width: 1440, height: 900 } });

const cardPath = "/api/v1/profile/card";
const headers = { "X-AHC-CSRF": "1" };

async function register(request: APIRequestContext, handle: string) {
  const result = await request.post("/api/v1/identity/register", {
    headers,
    data: { handle, email: `${handle}@example.invalid`, password: randomUUID() },
  });
  expect(result.status()).toBe(200);
}

async function saveFixture(request: APIRequestContext, face: CardFace) {
  const result = await request.put(cardPath, { headers, data: face });
  expect(result.status()).toBe(200);
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.AHC_E2E_EVIDENCE_DIR;
  await page.screenshot({ path: dir ? join(dir, name) : info.outputPath(name), fullPage: true });
}

async function renderedHandles(page: Page, number: number): Promise<string[]> {
  await expect(page).toHaveURL("/people");
  // 加载时仍展示上一页。等目标页真正渲染，并确认这一页的列表已就绪。
  await expect(page.getByText(new RegExp(`^第 ${number} 页 · 本页`))).toBeVisible();
  await expect(page.getByRole("list", { name: "玩家名片" })).toHaveAttribute("aria-busy", "false");
  const handles = page.getByTestId("directory-card").locator(".directory-handle");
  await expect(handles.first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/[\w.+-]+@[\w.-]+\.[\w-]+/);
  return (await handles.allTextContents()).map((text) => text.trim().slice(1)); // 卡片显示 @handle
}

test("C8、C9 匿名直达两个页面时提示登录，世界页隐藏名片和目录入口", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("session-label")).toHaveText("未登录");
  await expect(page.getByTestId("hud-my-card")).toHaveCount(0);
  await expect(page.getByTestId("hud-people")).toHaveCount(0);
  for (const path of ["/me/card", "/people"]) {
    await page.goto(path);
    await expect(page.getByTestId("need-login")).toContainText("请先登录");
    await expect(page.getByRole("link", { name: /登录/ })).toHaveAttribute("href", "/login");
    await expect(page).toHaveURL(path);
  }
});

test("C3–C5、C9 登录后从世界打开名片，保存全部字段并刷新，拒绝九个标签", async ({ page, browser }, info) => {
  console.log("Chromium", browser.version());
  const handle = `profile_${randomBytes(6).toString("hex")}`;
  await register(page.request, handle);
  await page.goto("/");
  await expect(page.getByTestId("session-label")).toHaveText(handle);
  await expect(page.getByTestId("hud-people")).toBeVisible();
  await page.getByTestId("hud-my-card").click();
  await expect(page).toHaveURL("/me/card");

  const name = page.getByTestId("card-display-name");
  const bio = page.getByTestId("card-bio");
  const tags = page.getByTestId("card-tags");
  const save = page.getByTestId("card-save");
  await expect(name).toHaveValue(handle.slice(0, 16));
  await expect(page.getByTestId("card-sprite-Scholar")).toBeChecked();
  await expect(bio).toHaveValue("");
  await expect(tags).toHaveValue("");

  let writes = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && new URL(request.url()).pathname === cardPath) writes++;
  });
  await name.fill("林间的园丁");
  await page.getByTestId("card-sprite-Gardener").check();
  await bio.fill("在礼堂旁记录今天开放的花。");
  await tags.fill("园艺, 摄影");
  await save.click();
  await expect(page.getByTestId("card-saved")).toBeVisible();
  expect(writes).toBe(1);
  await screenshot(page, info, "r1-card-edit.png");

  await page.reload();
  await expect(name).toHaveValue("林间的园丁");
  await expect(page.getByTestId("card-sprite-Gardener")).toBeChecked();
  await expect(bio).toHaveValue("在礼堂旁记录今天开放的花。");
  await expect(tags).toHaveValue(/^园艺[,\s]+摄影$/);
  await tags.fill("一 二 三 四 五 六 七 八 九");
  await save.click();
  await expect(page.getByTestId("card-field-error-tags")).toBeVisible();
  expect(writes).toBe(1);
});

test("C6、C7、C9 从世界浏览公开名片，使用服务端游标翻页并返回第一页", async ({ page, request }, info) => {
  test.setTimeout(120_000); // 21 个真实账号逐一执行密码哈希。
  // 并行用例使用 campus_、profile_、walk_、ws_ 等前缀。数字前缀让首卡不受其注册时机影响。
  const prefix = `0${randomBytes(5).toString("hex")}_`;
  const viewer = prefix + "00";
  const peer = prefix + "01";
  await register(page.request, viewer);
  await saveFixture(page.request, { displayName: "湖边写生", sprite: "Painter", bio: "周末来画礼堂。", tags: ["速写"] });
  // 独立的 request fixture 拥有自己的 Cookie，不会覆盖浏览器里 viewer 的会话。
  await register(request, peer);
  await saveFixture(request, { displayName: "午间跑者", sprite: "Runner", bio: "沿着草地慢跑。", tags: ["跑步"] });
  const registered = [viewer, peer];
  for (let index = 2; index <= 20; index++) {
    const handle = prefix + String(index).padStart(2, "0");
    await register(request, handle);
    registered.push(handle);
  }

  await page.goto("/");
  await expect(page.getByTestId("session-label")).toHaveText(viewer);
  await page.getByTestId("hud-people").click();
  const firstHandles = await renderedHandles(page, 1);
  const cards = page.getByTestId("directory-card");
  const firstCard = await cards.first().innerText();
  const fields = new Map([
    [viewer, ["湖边写生", "美院画手", "速写"]],
    [peer, ["午间跑者", "晨跑达人", "跑步"]],
  ]);
  const ownHandles = new Set(registered);
  const seen: string[] = [];
  const next = page.getByTestId("directory-next");
  await expect(next).toBeEnabled(); // 本用例注册的账号本身就需要超过一页。
  let handles = firstHandles;
  let number = 1;
  while (true) {
    for (const handle of handles) {
      if (!ownHandles.has(handle)) continue;
      seen.push(handle);
      const details = fields.get(handle);
      if (details) {
        const card = cards.filter({ has: page.getByText(`@${handle}`, { exact: true }) });
        for (const text of details) await expect(card).toContainText(text);
        if (handle === viewer) await screenshot(page, info, "r1-directory.png");
      }
    }
    if (await next.isDisabled()) break;
    // 从当前渲染页的末尾取游标；不把并发请求的响应当作页面内容。
    const after = handles.at(-1);
    await Promise.all([
      page.waitForRequest((request) => {
        const url = new URL(request.url());
        return request.method() === "GET" && url.pathname === "/api/v1/profile/directory" &&
          url.searchParams.get("after") === after;
      }),
      next.click(),
    ]);
    number++;
    handles = await renderedHandles(page, number);
    if (number === 2) {
      for (const handle of handles) expect(firstHandles).not.toContain(handle);
    }
  }
  // 比较有序序列，缺项、重复和乱序都会导致失败。
  expect(seen).toEqual([...registered].sort());
  await page.getByTestId("directory-first").click();
  await renderedHandles(page, 1);
  await expect(cards.first()).toHaveText(firstCard, { useInnerText: true });
});
