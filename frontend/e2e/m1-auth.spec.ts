import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

test.use({ browserName: "chromium", viewport: { width: 1440, height: 900 } });

function newAccount() {
  const handle = `campus_${randomBytes(5).toString("hex")}`;
  return { handle, email: `${handle}@example.invalid`, password: randomUUID() };
}

type Account = ReturnType<typeof newAccount>;

async function existingAccount(request: APIRequestContext): Promise<Account> {
  const account = newAccount();
  // The API fixture has its own cookie jar. The browser starts anonymous.
  const result = await request.post("/api/v1/identity/register", {
    headers: { "X-AHC-CSRF": "1" },
    data: account,
  });
  expect(result.status()).toBe(200);
  return account;
}

async function fillCredentials(page: Page, email: string, password: string) {
  await page.getByTestId("auth-email").fill(email);
  await page.getByTestId("auth-password").fill(password);
}

async function fillRegistration(page: Page, account: Account) {
  await fillCredentials(page, account.email, account.password);
  await page.getByTestId("auth-handle").fill(account.handle);
}

async function screenshot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.AHC_E2E_EVIDENCE_DIR;
  const path = dir ? join(dir, name) : info.outputPath(name);
  await page.screenshot({ path, fullPage: true });
}

async function submit(page: Page, action: "login" | "register", expectedStatus: number) {
  const [response] = await Promise.all([
    page.waitForResponse((res) =>
      new URL(res.url()).pathname === `/api/v1/identity/${action}` && res.request().method() === "POST"
    ),
    page.getByTestId("auth-submit").click(),
  ]);
  expect(response.status()).toBe(expectedStatus);
}

async function expectAnonymous(page: Page) {
  await expect(page).toHaveURL("/");
  await expect(page.getByTestId("session-label")).toHaveText("未登录");
  await expect(page.getByTestId("hud-login-link")).toBeVisible();
  await expect(page.getByTestId("hud-register-link")).toBeVisible();
  await expect(page.getByTestId("hud-logout")).toHaveCount(0);
}

async function expectSignedIn(page: Page, handle: string) {
  await expect(page).toHaveURL("/");
  const label = page.getByTestId("session-label");
  await expect(label).toHaveText(handle);
  // A correct text node can still be visually truncated by the HUD.
  await expect.poll(() => label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(page.getByTestId("hud-logout")).toBeVisible();
}

test("F3–F5 匿名世界、注册、刷新、登出，以及使用原账号再次登录", async ({ page, browser }, info) => {
  console.log("Chromium", browser.version());
  const account = newAccount();
  await page.goto("/");
  await expectAnonymous(page);
  await page.getByTestId("hud-register-link").click();
  await expect(page).toHaveURL("/register");
  await fillRegistration(page, account);
  await expect(page.getByTestId("auth-password")).toHaveAttribute("type", "password");
  await screenshot(page, info, "r1-auth-register.png");

  await submit(page, "register", 200);
  await expectSignedIn(page, account.handle);
  await page.reload();
  await expectSignedIn(page, account.handle);
  await expect(page.getByTestId("world-status")).toContainText("地图");
  await screenshot(page, info, "r1-auth-world-signed-in.png");

  await page.getByTestId("hud-logout").click();
  await expectAnonymous(page);
  await page.reload();
  await expectAnonymous(page);
  await page.getByTestId("hud-login-link").click();
  await expect(page).toHaveURL("/login");
  await fillCredentials(page, account.email, account.password);
  await submit(page, "login", 200);
  await expectSignedIn(page, account.handle);
});

test("F6 已注册账号输错密码时留在登录页并显示错误", async ({ page, request }, info) => {
  const account = await existingAccount(request);
  await page.goto("/login");
  await fillCredentials(page, account.email, randomUUID());
  await submit(page, "login", 401);
  await expect(page).toHaveURL("/login");
  await expect(page.getByTestId("auth-error")).toHaveText("邮箱或密码不正确");
  await screenshot(page, info, "r1-auth-error.png");
});

test("F7 新邮箱使用已占用的 handle 时显示冲突提示", async ({ page, request }) => {
  const existing = await existingAccount(request);
  const account = { ...newAccount(), handle: existing.handle };
  await page.goto("/register");
  await fillRegistration(page, account);
  await submit(page, "register", 409);
  await expect(page).toHaveURL("/register");
  await expect(page.getByTestId("auth-error")).toHaveText("这个 handle 已被占用");
});

test("F8 大写 handle 只提示字段错误，改正后才发送注册请求", async ({ page }) => {
  let registrationRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/identity/register") {
      registrationRequests += 1;
    }
  });
  const account = newAccount();
  await page.goto("/register");
  await fillRegistration(page, { ...account, handle: account.handle.toUpperCase() });
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("field-error-handle")).toBeVisible();
  expect(registrationRequests).toBe(0);

  await page.getByTestId("auth-handle").fill(account.handle);
  await submit(page, "register", 200);
  await expectSignedIn(page, account.handle);
  expect(registrationRequests).toBe(1);
});
