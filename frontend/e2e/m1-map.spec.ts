import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorldInfo } from "../src/infrastructure/contract";

const bundledVersion = "m0-auditorium-20261129";
const vectors = JSON.parse(readFileSync(new URL("../../contract/test-vectors/ws-frames.json", import.meta.url), "utf8")) as {
  server: Array<{ kind: string; info?: WorldInfo }>;
};

async function enterWorld(page: Page, version: string) {
  const info = vectors.server.find((frame) => frame.kind === "Welcome")?.info;
  if (!info) throw new Error("契约样例缺少 Welcome.info");
  const world: WorldInfo = {
    rules: info.rules,
    map: { ...info.map, version, width: 100, height: 75, tileSize: 16, spawn: { x: 61, y: 35 } },
  };
  await page.route("**/api/v1/world/info", (route) => route.fulfill({ json: world }));
  await page.goto("/");
}

function screenshotPath(testInfo: TestInfo, name: string): string {
  const directory = process.env.AHC_E2E_EVIDENCE_DIR;
  return directory ? join(directory, name) : testInfo.outputPath(name);
}

async function expectTerrainCanvas(canvas: Locator) {
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvas.evaluate((element) => {
    const ctx = (element as HTMLCanvasElement).getContext("2d");
    if (!ctx) throw new Error("地图缩略图缺少 2D 画布");
    return ([[50, 37], [61, 35]] as const).map(([x, y]) =>
      Array.from(ctx.getImageData(x, y, 1, 1).data)
    );
  })).toEqual([[181, 101, 90, 255], [143, 207, 107, 255]]);
}

async function expectWorldPixels(page: Page) {
  const world = page.getByTestId("world-canvas");
  await expect(world).toBeVisible();
  // 截取实际合成帧；WebGL 默认可在显示后清空 drawing buffer。
  await expect.poll(async () => {
    const png = await world.screenshot({ scale: "css" });
    return page.evaluate(async (base64) => {
      const image = new Image();
      image.src = "data:image/png;base64," + base64;
      await image.decode();
      const sample = document.createElement("canvas");
      sample.width = 97;
      sample.height = 1;
      const ctx = sample.getContext("2d");
      if (!ctx) throw new Error("无法检查世界截图像素");
      ctx.drawImage(image, Math.floor(image.width / 2) - 48, Math.floor(image.height / 2), 97, 1, 0, 0, 97, 1);
      return [0, 48, 96].map((x) => Array.from(ctx.getImageData(x, 0, 1, 1).data));
    }, png.toString("base64"));
  }, { timeout: 15000 }).toEqual([
    [232, 216, 168, 255], // (60,35) Path
    [242, 140, 40, 255],  // 视口中心的人类标记
    [143, 207, 107, 255], // (62,35) Grass
  ]);
}

test.use({ viewport: { width: 1440, height: 900 } });

test("匹配的地图在世界、小地图和大地图显示真实地形及居中角色", async ({ page, browser }, testInfo) => {
  console.log("Chromium", browser.version());
  await enterWorld(page, bundledVersion);
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  await expect(page.getByTestId("hp-immune")).toContainText("不可攻击");
  await expect(page.getByTestId("hp-immune")).toBeVisible();
  await expect(page.locator(".bg-hp")).toHaveCount(0);
  await expect(page.getByRole("progressbar", { name: /HP|生命/i })).toHaveCount(0);
  await expectTerrainCanvas(page.getByTestId("minimap-canvas"));
  await expectWorldPixels(page);
  await expect(page.getByTestId("map-error")).toHaveCount(0);
  await page.screenshot({ path: screenshotPath(testInfo, "r1-map-world.png"), fullPage: true });

  await page.keyboard.press("Space");
  await expectTerrainCanvas(page.getByTestId("big-map-canvas"));
  await page.screenshot({ path: screenshotPath(testInfo, "r1-map-bigmap.png"), fullPage: true });
});

test("地图版本不匹配时显示双方版本，坐标与大地图定位仍可用", async ({ page }, testInfo) => {
  await enterWorld(page, "other");
  const error = page.getByTestId("map-error");
  await expect(error).toBeVisible();
  await expect(error).toContainText("other");
  await expect(error).toContainText(bundledVersion);
  await expect(page.getByTestId("world-canvas")).toHaveCount(0);
  await expect(page.getByTestId("minimap-canvas")).toHaveCount(0);
  await expect(page.getByTestId("minimap-coords")).toHaveText("(61, 35)");
  await expect(page.getByTestId("mp-value")).toHaveText("100/100");
  await page.screenshot({ path: screenshotPath(testInfo, "r1-map-mismatch.png"), fullPage: true });

  await page.keyboard.press("Space");
  await expect(page.getByTestId("big-map")).toBeVisible();
  await expect(page.getByTestId("big-map-canvas")).toHaveCount(0);
  await page.getByTestId("coord-x").fill("10");
  await page.getByTestId("coord-y").fill("20");
  await page.getByTestId("big-map").getByRole("button", { name: "定位" }).click();
  await expect(page.getByTestId("selected-label")).toContainText("(10, 20)");
});
