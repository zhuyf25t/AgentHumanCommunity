// M6.3 社区：小地图人群与隐身、大地图「去人多的地方」、全服聊天的新账号等待、三张说明页、注册页。
// 发言、举报、禁言、邀请码的服务器规则由后端 PairingSpec P16/P17 覆盖（新账号要等 10 分钟，e2e 不等）。
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";

const csrf = { "X-AHC-CSRF": "1" };

async function player(context: BrowserContext, tag: string): Promise<Page> {
  const handle = `m63${tag}_${randomBytes(4).toString("hex")}`;
  const registration = await context.request.post("/api/v1/identity/register", {
    data: { handle, email: `${handle}@example.invalid`, password: randomUUID() }, headers: csrf,
  });
  expect(registration.status(), "注册测试账号").toBe(200);
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByTestId("connection-state")).toHaveText("已连接", { timeout: 20_000 });
  return page;
}

test("M6.3 人群、隐身、去人多的地方、全服聊天等待与说明页", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const contexts = [await browser.newContext({ baseURL }), await browser.newContext({ baseURL })];
  try {
    const a = await player(contexts[0]!, "a");
    const b = await player(contexts[1]!, "b");

    await test.step("① 对方在线时小地图出现人群点", async () => {
      await expect(a.getByTestId("minimap-crowd").first()).toBeVisible({ timeout: 25_000 });
      await expect(a.getByTestId("map-invisible")).toHaveAttribute("aria-pressed", "false");
    });

    await test.step("② 对方隐身后人群点消失，取消后又出现", async () => {
      await b.getByTestId("map-invisible").click();
      await expect(b.getByTestId("map-invisible")).toHaveAttribute("aria-pressed", "true");
      await expect(a.getByTestId("minimap-crowd")).toHaveCount(0, { timeout: 25_000 });
      await b.getByTestId("map-invisible").click();
      await expect(b.getByTestId("map-invisible")).toHaveAttribute("aria-pressed", "false");
      await expect(a.getByTestId("minimap-crowd").first()).toBeVisible({ timeout: 25_000 });
    });

    await test.step("③ 大地图里「去人多的地方」选好人群旁边的目的地", async () => {
      await a.getByTestId("action-bar").getByRole("button", { name: /^穿越/ }).click();
      const map = a.getByTestId("big-map");
      await expect(map).toBeVisible();
      await expect(map.getByTestId("big-map-crowd").first()).toBeVisible();
      await map.getByTestId("big-map-busiest").click();
      await expect(map.getByTestId("selected-label")).not.toContainText("未选择");
      await a.keyboard.press("Escape");
      await expect(map).toHaveCount(0);
    });

    await test.step("④ 全服聊天：新账号 10 分钟内不能发言，面板说明只有真人", async () => {
      await a.getByTestId("chat-toggle").click();
      await a.getByTestId("chat-global").click();
      const panel = a.getByTestId("global-chat");
      await expect(panel).toContainText("只有真人");
      await expect(panel.getByTestId("global-input")).toBeDisabled();
      await expect(panel.getByTestId("global-note")).toContainText("10 分钟");
      const agentStyle = await a.request.get("/api/v1/community/chat");
      expect(agentStyle.status(), "人类会话可以读").toBe(200);
    });

    await test.step("⑤ 说明页与注册页", async () => {
      for (const [path, id] of [["/welcome", "info-welcome"], ["/privacy", "info-privacy"], ["/terms", "info-terms"]] as const) {
        await a.goto(path);
        await expect(a.getByTestId(id)).toBeVisible();
      }
      const fresh = await contexts[1]!.browser()!.newContext({ baseURL });
      contexts.push(fresh);
      const page = await fresh.newPage();
      await page.goto("/register");
      await expect(page.getByTestId("auth-terms")).toHaveAttribute("href", "/terms");
      const info = await page.request.get("/api/v1/community/info");
      const { inviteRequired } = await info.json() as { inviteRequired: boolean };
      await expect(page.getByTestId("auth-invite")).toHaveCount(inviteRequired ? 1 : 0);
    });
  } finally {
    for (const context of contexts) await context.close();
  }
});
