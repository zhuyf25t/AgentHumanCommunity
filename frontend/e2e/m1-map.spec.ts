import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pixelAt } from "../src/art/pixels";
import { paintMinimap } from "../src/art/terrain";
import type { WorldInfo } from "../src/infrastructure/contract";
import { terrainAt } from "../src/shared/map/tiledMap";
import { campusGrid, readWorldPixels, scholarSamples, terrainSample } from "./helpers/m1-world-pixels";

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
  const points = [{ x: 50, y: 37 }, { x: 61, y: 35 }];
  expect(points.map(tile => terrainAt(campusGrid, tile))).toEqual(["Building", "Grass"]);
  const texture = paintMinimap(campusGrid);
  await expect.poll(() => canvas.evaluate((node, tiles) => {
    const ctx = (node as HTMLCanvasElement).getContext("2d");
    if (!ctx) throw new Error("地图缩略图缺少 2D 画布");
    return tiles.map(({ x, y }) => Array.from(ctx.getImageData(x, y, 1, 1).data));
  }, points)).toEqual(points.map(({ x, y }) => pixelAt(texture, x, y)));
}

async function expectWorldPixels(page: Page) {
  const world = page.getByTestId("world-canvas");
  await expect(world).toBeVisible();
  const path = { x: 60, y: 35 };
  const spawn = { x: 61, y: 35 };
  const grass = { x: 62, y: 35 };
  expect([path, grass].map(tile => terrainAt(campusGrid, tile))).toEqual(["Path", "Grass"]);
  const samples = [terrainSample(path), ...scholarSamples(spawn, "S"), terrainSample(grass)];
  await expect.poll(() => readWorldPixels(world, { x: 61.5, y: 35.5 }, samples), { timeout: 15000 })
    .toEqual(samples.map(sample => sample.rgba));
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

  await page.keyboard.press("m");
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

  await page.keyboard.press("m");
  await expect(page.getByTestId("big-map")).toBeVisible();
  await expect(page.getByTestId("big-map-canvas")).toHaveCount(0);
  await page.getByTestId("coord-x").fill("10");
  await page.getByTestId("coord-y").fill("20");
  await page.getByTestId("big-map").getByRole("button", { name: "定位" }).click();
  await expect(page.getByTestId("selected-label")).toContainText("(10, 20)");
});
