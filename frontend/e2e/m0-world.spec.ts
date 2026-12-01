import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";

const attachment = (name: string) =>
  fileURLToPath(new URL(`../../collab/reports/attachments/000/r1-${name}.png`, import.meta.url));

test("world status, minimap and big map use the live contract", async ({ page, browser }) => {
  console.log(`Chromium ${browser.version()}`);
  const byId = (id: string) => page.getByTestId(id);
  await page.goto("/");
  await expect(byId("world-status")).toContainText("地图 100×75 格");
  await expect(byId("session-label")).toHaveText("未登录");
  await expect(byId("mp-value")).toHaveText("100/100");

  const minimap = byId("minimap");
  await expect(minimap).toBeVisible();
  const box = await minimap.boundingBox();
  if (!box) throw new Error("小地图无可见边界");
  expect(box.x + box.width).toBeGreaterThanOrEqual(1440 - 24);
  expect(box.y).toBeLessThanOrEqual(24);
  await expect(byId("minimap-coords")).toHaveText("(61, 35)");
  await page.screenshot({ path: attachment("world-idle"), fullPage: true });

  await page.keyboard.press("Space");
  await expect(byId("big-map")).toBeHidden();
  await page.keyboard.press("m");
  const overlay = byId("big-map");
  await expect(overlay).toBeVisible();
  await byId("big-map-viewport").hover();
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => {
    const title = await overlay.locator("header").innerText();
    return Number(title.match(/缩放 (\d+(?:\.\d+)?)×/)?.[1]);
  }).toBeGreaterThan(1);

  await byId("big-map-surface").click();
  await expect(byId("selected-label")).toContainText("(");
  await byId("coord-x").fill("10");
  await byId("coord-y").fill("20");
  await overlay.getByRole("button", { name: "定位" }).click();
  await expect(byId("selected-label")).toContainText("(10, 20)");
  await expect(byId("teleport-confirm")).toBeDisabled();
  await page.screenshot({ path: attachment("bigmap-open"), fullPage: true });

  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await minimap.click();
  await expect(overlay).toBeVisible();
  await byId("coord-x").press("m");
  await expect(overlay).toBeVisible();
});
