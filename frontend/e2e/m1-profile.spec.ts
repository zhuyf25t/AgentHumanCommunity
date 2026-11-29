import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { DirectoryPageSchema, type CardFace, type DirectoryPage } from "../src/infrastructure/contract";

test.use({ browserName: "chromium", viewport: { width: 1440, height: 900 } });

const cardPath = "/api/v1/profile/card";
const directoryPath = "/api/v1/profile/directory";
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

async function showDirectory(page: Page, after: string | null, open: () => Promise<unknown>): Promise<DirectoryPage> {
  const [response] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === directoryPath && url.searchParams.get("after") === after &&
        response.request().method() === "GET" && response.status() === 200;
    }),
    open(),
  ]);
  const data = DirectoryPageSchema.parse(await response.json());
  const cards = page.getByTestId("directory-card");
  await expect(cards).toHaveCount(data.cards.length);
  for (const [index, { handle }] of data.cards.entries()) {
    await expect(cards.nth(index)).toContainText(handle);
  }
  await expect(page).toHaveURL("/people");
  await expect(page.locator("body")).not.toContainText(/[\w.+-]+@[\w.-]+\.[\w-]+/);
  return data;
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
  const prefix = `0${randomBytes(5).toString("hex")}_`;
  const viewer = prefix + "00";
  const peer = prefix + "01";
  await register(page.request, viewer);
  await saveFixture(page.request, { displayName: "湖边写生", sprite: "Painter", bio: "周末来画礼堂。", tags: ["速写"] });
  // 独立的 request fixture 拥有自己的 Cookie，不会覆盖浏览器里 viewer 的会话。
  await register(request, peer);
  await saveFixture(request, { displayName: "午间跑者", sprite: "Runner", bio: "沿着草地慢跑。", tags: ["跑步"] });
  await page.goto("/");
  await expect(page.getByTestId("session-label")).toHaveText(viewer);
  const first = await showDirectory(page, null, () => page.getByTestId("hud-people").click());
  expect(first.cards.length).toBeGreaterThanOrEqual(2);

  const expected = new Map([
    [viewer, ["湖边写生", "画家", "速写"]],
    [peer, ["午间跑者", "跑者", "跑步"]],
  ]);
  let listing = first;
  // 已使用过的本地库里，这两张卡可能不在第一页。
  while (expected.size > 0) {
    for (const { handle } of listing.cards) {
      const fields = expected.get(handle);
      if (!fields) continue;
      const card = page.getByTestId("directory-card").filter({ hasText: handle });
      for (const field of fields) await expect(card).toContainText(field);
      expected.delete(handle);
    }
    if (expected.size === 0) break;
    if (!listing.next) throw new Error("用户列表没有返回本轮创建的两张名片");
    listing = await showDirectory(page, listing.next, () => page.getByTestId("directory-next").click());
  }
  await screenshot(page, info, "r1-directory.png");

  for (let index = 2; index <= 20; index++) {
    await register(request, prefix + String(index).padStart(2, "0"));
  }
  const pageOne = await showDirectory(page, null, () => page.reload());
  expect(pageOne.cards).toHaveLength(20);
  if (!pageOne.next) throw new Error("超过 20 个账号时应返回下一页游标");
  const next = page.getByTestId("directory-next");
  await expect(next).toBeEnabled();
  const pageTwo = await showDirectory(page, pageOne.next, () => next.click());
  expect(pageTwo.cards.length).toBeGreaterThan(0);
  const firstHandles = pageOne.cards.map((card) => card.handle);
  for (const card of pageTwo.cards) expect(firstHandles).not.toContain(card.handle);
  const again = await showDirectory(page, null, () => page.getByTestId("directory-first").click());
  expect(again.cards.map((card) => card.handle)).toEqual(firstHandles);
});
