// Browser-level wheel follow-up for M4. Usage: node <this file> <origin> <evidence directory>.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [origin, output] = process.argv.slice(2);
assert(origin && output, 'Provide the LAN origin and output directory');
const { chromium, expect: defaultExpect } = createRequire(resolve('frontend/package.json'))('@playwright/test');
const expect = defaultExpect.configure({ timeout: 12000 });
const report = { origin, startedUtc: new Date().toISOString(), browserStyleOverride: false, sizes: {} };
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const xy = (x, y) => ({ x, y });
const same = (a, b) => a.x === b.x && a.y === b.y;
const sizes = [{ width: 1440, height: 900 }, { width: 1366, height: 768 }];
const map = page => page.getByRole('dialog', { name: '大地图' });

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
}

async function atThree(page) {
  await page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ }).click();
  await expect(page.getByTestId('big-map-canvas')).toBeVisible();
  await page.getByTestId('coord-x').fill('60');
  await page.getByTestId('coord-y').fill('35');
  await map(page).getByRole('button', { name: '定位', exact: true }).click();
  await expect(map(page).locator('header > span')).toContainText('缩放 3.00×');
  await settle(page);
}

async function read(page) {
  return page.getByTestId('big-map-viewport').evaluate(viewport => {
    const surface = viewport.querySelector('[data-testid="big-map-surface"]');
    const canvas = surface.querySelector('canvas');
    const { x, y } = viewport.getBoundingClientRect();
    const r = surface.getBoundingClientRect();
    const caption = viewport.closest('section').querySelector('header > span').textContent;
    return {
      zoom: Number(/缩放\s+(\d+(?:\.\d+)?)×/.exec(caption)?.[1]),
      scroll: { x: viewport.scrollLeft, y: viewport.scrollTop },
      range: { x: viewport.scrollWidth - viewport.clientWidth, y: viewport.scrollHeight - viewport.clientHeight },
      viewport: { x, y, width: viewport.clientWidth, height: viewport.clientHeight },
      surface: { x: r.x, y: r.y, width: r.width, height: r.height },
      map: { width: canvas.width, height: canvas.height },
      gutter: { vertical: viewport.offsetWidth - viewport.clientWidth, horizontal: viewport.offsetHeight - viewport.clientHeight },
    };
  });
}

function tile(m, cursor) {
  return xy(Math.floor((cursor.x - m.surface.x) * m.map.width / m.surface.width),
    Math.floor((cursor.y - m.surface.y) * m.map.height / m.surface.height));
}

async function send(page, kind, dx, dy) {
  const before = await read(page);
  const cursor = xy(Math.round(before.viewport.x + before.viewport.width / 2),
    Math.round(before.viewport.y + before.viewport.height / 2));
  await page.mouse.move(cursor.x, cursor.y);
  await page.getByTestId('big-map-viewport').evaluate(viewport => {
    window.r4Wheel = null;
    viewport.addEventListener('wheel', event => setTimeout(() => {
      window.r4Wheel = { x: event.deltaX, y: event.deltaY, mode: event.deltaMode,
        trusted: event.isTrusted, prevented: event.defaultPrevented };
    }, 0), { capture: true, passive: true, once: true });
  });
  await page.mouse.wheel(dx, dy);
  await page.waitForFunction(() => window.r4Wheel !== null);
  await settle(page);
  const event = await page.evaluate(() => window.r4Wheel);
  const after = await read(page);
  const expectedPan = xy(clamp(before.scroll.x + dx, 0, before.range.x), clamp(before.scroll.y + dy, 0, before.range.y));
  const oldTile = tile(before, cursor);
  const newTile = tile(after, cursor);
  const sent = event.trusted && event.mode === 0 && event.x === dx && event.y === dy;
  const passed = sent && (kind === 'vertical-up'
    ? before.zoom === 3 && after.zoom === 3.75 && same(oldTile, newTile)
    : before.zoom === 3 && after.zoom === 3 && same(after.scroll, expectedPan)
      && expectedPan.x === before.scroll.x + dx && expectedPan.y === before.scroll.y + dy);
  return { kind, cursor, event, expectedPan: kind === 'vertical-up' ? undefined : expectedPan,
    oldTile, newTile, before, after, passed };
}

const browser = await chromium.launch({ executablePath: process.env.AHC_A5_CHROMIUM, headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-unsafe-swiftshader'] });
report.chromium = browser.version();
try {
  for (const viewport of sizes) {
    const size = `${viewport.width}x${viewport.height}`;
    const result = report.sizes[size] = { steps: [] };
    const context = await browser.newContext({ baseURL: origin, viewport });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await atThree(page);
      result.steps.push(await send(page, 'horizontal-right', 120, 0));
      result.steps.push(await send(page, 'horizontal-left', -120, 0));
      result.steps.push(await send(page, 'vertical-up', 0, -120));
      await map(page).getByRole('button', { name: '关闭', exact: true }).click();
      await expect(map(page)).toBeHidden();
      await atThree(page);
      result.steps.push(await send(page, 'mixed-right-down', 120, 36));
      result.steps.push(await send(page, 'mixed-left-up', -120, -36));
      result.passed = result.steps.every(step => step.passed);
      console.log(size, result.steps.map(step => `${step.kind}=${step.passed}`).join(' '));
      if (!result.passed && !process.exitCode) process.exitCode = 1;
    } catch (error) {
      result.error = String(error.stack ?? error);
      console.error(size, result.error);
      process.exitCode = 2;
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  report.endedUtc = new Date().toISOString();
  await writeFile(resolve(output, 'r4-a5-wheel-recovery.json'), `${JSON.stringify(report, null, 2)}\n`);
}
