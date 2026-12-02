// Run from the repository root after `npm ci --prefix frontend` and Playwright's Chromium installation.
// Set AHC_A5_CHROMIUM to use an existing Chromium executable instead.
// node collab/reports/attachments/065/r1-a5-browser.mjs http://127.0.0.1:PORT PATH_TO_LAN_JAR OUTPUT_DIRECTORY
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [origin, jarPath, output] = process.argv.slice(2);
assert(origin && jarPath && output, 'Supply the running LAN origin, corresponding JAR, and output directory');
const require = createRequire(resolve('frontend/package.json'));
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 12000 });
const product = '32712c3988877683cb698f9e99a32feeebc7e63e';
const report = { product, origin, jarPath: resolve(jarPath), sizes: {}, startedUtc: new Date().toISOString() };
// Different walkable cells keep successive players clear of each other's presence grace period.
const layouts = [
  { viewport: { width: 1440, height: 900 }, target: { x: 60, y: 35 } },
  { viewport: { width: 1366, height: 768 }, target: { x: 62, y: 35 } },
  { viewport: { width: 390, height: 844 }, target: { x: 60, y: 34 } },
];
const xy = point => `(${point.x}, ${point.y})`;
const round = value => Math.round(value * 100) / 100;
const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));
const sameTile = (a, b) => a?.x === b?.x && a?.y === b?.y;
const visible = (f, low, high) => f >= low && f < high;
const pathIs = (requestOrResponse, pathname) => new URL(requestOrResponse.url()).pathname === `/api/v1/${pathname}`;

async function hash(path) {
  const digest = createHash('sha256');
  for await (const data of createReadStream(path)) digest.update(data);
  return digest.digest('hex');
}

async function stable(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function metrics(page) {
  return page.getByTestId('big-map-viewport').evaluate(viewport => {
    const surface = viewport.querySelector('[data-testid="big-map-surface"]');
    const canvas = surface.querySelector('canvas');
    const rectangle = element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      viewport: { ...rectangle(viewport), width: viewport.clientWidth, height: viewport.clientHeight },
      surface: rectangle(surface),
      content: rectangle(surface.parentElement),
      map: { width: canvas.width, height: canvas.height },
      scroll: { x: viewport.scrollLeft, y: viewport.scrollTop },
      max: { x: viewport.scrollWidth - viewport.clientWidth, y: viewport.scrollHeight - viewport.clientHeight },
      touchAction: getComputedStyle(viewport).touchAction,
    };
  });
}

function pointAt(m, fx, fy) {
  return {
    x: Math.round(m.surface.x + m.surface.width * fx),
    y: Math.round(m.surface.y + m.surface.height * fy),
  };
}

function projection(m, cursor) {
  return {
    x: m.map.width * (cursor.x - m.surface.x) / m.surface.width,
    y: m.map.height * (cursor.y - m.surface.y) / m.surface.height,
  };
}

function tileAt(m, cursor) {
  if (!visible(cursor.x, m.surface.x, m.surface.x + m.surface.width)
      || !visible(cursor.y, m.surface.y, m.surface.y + m.surface.height)) return null;
  const p = projection(m, cursor);
  return { x: Math.floor(p.x), y: Math.floor(p.y) };
}

// Ideal scroll is derived independently from the *terrain surface* geometry.
// Keep the legally reachable scroll, the actual scroll, and the resulting tiles.
function compareAnchor(before, after, cursor) {
  const old = projection(before, cursor);
  const newProjection = projection(after, cursor);
  const ideal = {
    x: after.surface.x + after.surface.width * old.x / before.map.width - cursor.x + after.scroll.x,
    y: after.surface.y + after.surface.height * old.y / before.map.height - cursor.y + after.scroll.y,
  };
  const bounded = {
    x: clamp(ideal.x, 0, after.max.x), y: clamp(ideal.y, 0, after.max.y),
  };
  const previousTile = tileAt(before, cursor);
  const actualTile = tileAt(after, cursor);
  const bestTile = tileAt(after, { x: cursor.x + bounded.x - after.scroll.x, y: cursor.y + bounded.y - after.scroll.y });
  const rounded = p => ({ x: round(p.x), y: round(p.y) });
  return {
    cursor, previousTile, actualTile, bestTile, sameTile: sameTile(previousTile, actualTile),
    fractionalDrift: rounded({ x: newProjection.x - old.x, y: newProjection.y - old.y }),
    oldScroll: before.scroll, actualScroll: after.scroll, idealScroll: rounded(ideal), bestScroll: rounded(bounded), maxScroll: after.max,
    clampRequired: { x: Math.abs(ideal.x - bounded.x) > 0.75, y: Math.abs(ideal.y - bounded.y) > 0.75 },
    residualScroll: rounded({ x: after.scroll.x - bounded.x, y: after.scroll.y - bounded.y }),
  };
}

async function zoom(page, cursor, from, direction) {
  const before = await metrics(page);
  const to = clamp(from * (direction < 0 ? 1.25 : 0.8), 1, 6);
  await page.mouse.move(cursor.x, cursor.y);
  await page.mouse.wheel(0, direction * 120);
  await expect(page.getByRole('dialog', { name: '大地图' }).getByText(`缩放 ${to.toFixed(2)}×`, { exact: false })).toBeVisible();
  await stable(page);
  return { from: round(from), to: round(to), ...compareAnchor(before, await metrics(page), cursor) };
}

async function open(page) {
  await page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ }).click();
  await expect(page.getByTestId('big-map-canvas')).toBeVisible();
  await expect(page.getByTestId('selected-label')).toContainText('未选择');
  await stable(page);
}

async function close(page) {
  await page.getByRole('dialog', { name: '大地图' }).getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByTestId('big-map')).toBeHidden();
}

async function register(page) {
  const handle = `a5_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  await page.goto('/register');
  await page.getByTestId('auth-email').fill(`${handle}@example.invalid`);
  await page.getByTestId('auth-handle').fill(handle);
  await page.getByTestId('auth-password').fill(randomUUID());
  const [response] = await Promise.all([
    page.waitForResponse(response => pathIs(response, 'identity/register') && response.request().method() === 'POST'),
    page.getByTestId('auth-submit').click(),
  ]);
  assert.equal(response.status(), 200);
  await expect(page.getByTestId('connection-state')).toHaveText('已连接');
  await expect(page.getByTestId('minimap-coords')).toHaveText(/^\(\d+, \d+\)$/);
  return { handle, spawn: await page.getByTestId('minimap-coords').textContent() };
}

async function clickAt(page, position) {
  const expected = tileAt(await metrics(page), position);
  assert(expected, 'Click should land inside terrain');
  await page.mouse.click(position.x, position.y);
  const selected = await page.getByTestId('selected-label').textContent();
  const typed = {
    x: Number(await page.getByTestId('coord-x').inputValue()),
    y: Number(await page.getByTestId('coord-y').inputValue()),
  };
  return { position, expected, selected, typed, passed: selected.includes(xy(expected)) && sameTile(expected, typed) };
}

async function tracePointer(page) {
  await page.evaluate(() => {
    if (window.a5PointerEvents) return;
    window.a5PointerEvents = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'dragstart', 'click']) {
      document.addEventListener(type, event => window.a5PointerEvents.push({
        type, pointerType: event.pointerType, trusted: event.isTrusted, x: event.clientX, y: event.clientY,
        target: event.target.closest?.('[data-testid]')?.getAttribute('data-testid') ?? event.target.tagName,
      }), true);
    }
  });
}

async function drag(page, begin, delta) {
  const before = await metrics(page);
  const priorSelection = await page.getByTestId('selected-label').textContent();
  await page.evaluate(() => { window.a5PointerEvents.length = 0; });
  await page.mouse.move(begin.x, begin.y);
  await page.mouse.down();
  await page.mouse.move(begin.x + delta.x, begin.y + delta.y, { steps: 10 });
  const mid = await metrics(page);
  await page.mouse.up();
  await stable(page);
  const after = await metrics(page);
  const selection = await page.getByTestId('selected-label').textContent();
  const events = await page.evaluate(() => window.a5PointerEvents.slice());
  const intended = { x: clamp(before.scroll.x - delta.x, 0, after.max.x), y: clamp(before.scroll.y - delta.y, 0, after.max.y) };
  return {
    begin, delta, priorSelection, selection, before: before.scroll, mid: mid.scroll, actual: after.scroll, intended, events,
    passed: priorSelection === selection && (before.scroll.x !== after.scroll.x || before.scroll.y !== after.scroll.y)
      && Math.abs(after.scroll.x - intended.x) <= 1 && Math.abs(after.scroll.y - intended.y) <= 1
      && !events.some(event => event.type === 'dragstart' || event.type === 'pointercancel'),
  };
}

async function locate(page, target) {
  await page.getByTestId('coord-x').fill(String(target.x));
  await page.getByTestId('coord-y').fill(String(target.y));
  await page.getByRole('button', { name: '定位', exact: true }).click();
  await stable(page);
  const m = await metrics(page);
  const selected = await page.getByTestId('selected-label').textContent();
  const marker = await page.getByTestId('big-map-selected').boundingBox();
  const centerDelta = {
    x: round(marker.x + marker.width / 2 - m.viewport.x - m.viewport.width / 2),
    y: round(marker.y + marker.height / 2 - m.viewport.y - m.viewport.height / 2),
  };
  const canCenter = {
    x: m.scroll.x + centerDelta.x >= 0 && m.scroll.x + centerDelta.x <= m.max.x,
    y: m.scroll.y + centerDelta.y >= 0 && m.scroll.y + centerDelta.y <= m.max.y,
  };
  return { target, selected, centerDelta, canCenter, scroll: m.scroll, max: m.max, passed: selected.includes(xy(target)) };
}

async function teleport(page, target) {
  const confirm = page.getByTestId('teleport-confirm');
  await expect(confirm).toBeEnabled();
  const cost = await page.getByTestId('teleport-cost').textContent();
  const [response] = await Promise.all([
    page.waitForResponse(response => pathIs(response, 'world/teleport') && response.request().method() === 'POST'),
    confirm.click(),
  ]);
  const reply = await response.json();
  if (response.ok() && reply.avatar?.tile) {
    await expect(page.getByTestId('big-map')).toBeHidden();
    await expect(page.getByTestId('minimap-coords')).toHaveText(xy(reply.avatar.tile));
  }
  const hud = await page.getByTestId('minimap-coords').textContent();
  const overlayClosed = await page.getByTestId('big-map').isHidden();
  return {
    cost, request: response.request().postDataJSON(), status: response.status(), replyTile: reply.avatar?.tile,
    hud, overlayClosed, passed: response.status() === 200 && sameTile(reply.avatar?.tile, target),
  };
}

async function touchDrag(page, position) {
  const session = await page.context().newCDPSession(page);
  const [dx, dy] = [-88, -68];
  const before = await metrics(page);
  await page.evaluate(() => { window.a5PointerEvents.length = 0; });
  const send = (type, point) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : [],
  });
  await send('touchStart', position);
  for (let i = 1; i <= 10; i++) {
    await send('touchMove', { x: position.x + dx * i / 10, y: position.y + dy * i / 10 });
  }
  await send('touchEnd');
  await stable(page);
  const immediate = await metrics(page);
  await page.waitForTimeout(350);
  const settled = await metrics(page);
  const events = await page.evaluate(() => window.a5PointerEvents.slice());
  const selection = await page.getByTestId('selected-label').textContent();
  const tap = { x: position.x + 31, y: position.y + 19 };
  const expected = tileAt(settled, tap);
  await page.touchscreen.tap(tap.x, tap.y);
  await stable(page);
  const selectedAfterTap = await page.getByTestId('selected-label').textContent();
  await session.detach();
  return {
    position, dx, dy, before: before.scroll, immediate: immediate.scroll, settled: settled.scroll,
    selection, events, subsequentTap: { tap, expected, selectedAfterTap, passed: selectedAfterTap.includes(xy(expected)) },
  };
}

async function runLayout(browser, { viewport, target }, result) {
  const small = viewport.width === 390;
  const context = await browser.newContext({ baseURL: origin, viewport, hasTouch: small, isMobile: small });
  const page = await context.newPage();
  const errors = result.pageErrors = [];
  page.on('pageerror', error => errors.push(error.message));
  const network = result.network = [];
  page.on('response', response => {
    if (['identity/register', 'world/info', 'world/teleport'].some(path => pathIs(response, path))) {
      network.push({ method: response.request().method(), url: response.url(), status: response.status() });
    }
  });
  try {
    result.player = await register(page);
    await tracePointer(page);
    await open(page);
    result.initial = await metrics(page);
    result.wheel = [];
    const cursor = pointAt(result.initial, 0.6345, 0.3937);
    let current = 1;
    for (let i = 0; i < 9; i++) {
      result.wheel.push({ kind: 'interior-in', ...await zoom(page, cursor, current, -1) });
      current = clamp(current * 1.25, 1, 6);
    }
    await page.screenshot({ path: resolve(output, `r1-a5-${viewport.width}-zoom.png`) });
    for (let i = 0; i < 9; i++) {
      result.wheel.push({ kind: 'interior-out', ...await zoom(page, cursor, current, 1) });
      current = clamp(current / 1.25, 1, 6);
    }
    for (const [kind, fx, fy] of [['top-left-in', 0.025, 0.034], ['bottom-right-in', 0.975, 0.966]]) {
      await close(page);
      await open(page);
      const edge = await metrics(page);
      const anchor = pointAt(edge, fx, fy);
      result.wheel.push({ kind, ...await zoom(page, anchor, 1, -1) });
      result.wheel.push({ kind, ...await zoom(page, anchor, 1.25, -1) });
    }
    await close(page);
    await open(page);
    assert.notEqual(result.player.spawn, xy(target), 'Teleport should move to a distinct tile');
    result.locateFromOverview = await locate(page, target);
    await close(page);
    await open(page);
    await page.getByTestId('big-map-me').click();
    await expect(page.getByRole('dialog', { name: '大地图' }).getByText('缩放 3.00×', { exact: false })).toBeVisible();
    await stable(page);
    const m = await metrics(page);
    const center = { x: m.viewport.x + m.viewport.width / 2, y: m.viewport.y + m.viewport.height / 2 };
    result.youCenter = compareAnchor(m, m, center).actualTile;
    const origin = { x: Math.round(center.x), y: Math.round(center.y) };
    result.dragFromNoSelection = await drag(page, origin, { x: -70, y: -55 });
    result.singleClick = await clickAt(page, { x: origin.x + 23, y: origin.y + 31 });
    result.dragFromSelection = await drag(page, origin, { x: 62, y: 44 });
    result.clickAfterDrag = await clickAt(page, { x: origin.x - 27, y: origin.y - 19 });
    if (small) result.realTouch = await touchDrag(page, origin);
    result.locateFromZoomed = await locate(page, target);
    await page.screenshot({ path: resolve(output, `r1-a5-${viewport.width}-located.png`) });
    result.teleport = await teleport(page, target);
    assert.equal(result.teleport.status, 200);
    assert.deepEqual(result.teleport.request, { target });
    assert.deepEqual(result.teleport.replyTile, target);
  } finally {
    await context.close();
  }
}

await mkdir(output, { recursive: true });
report.jarSha256 = await hash(jarPath);
report.driverSha256 = await hash(new URL(import.meta.url));
const executablePath = process.env.AHC_A5_CHROMIUM;
const browser = await chromium.launch({
  executablePath, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-unsafe-swiftshader'],
});
report.chromium = browser.version();
report.chromiumExecutable = executablePath ?? chromium.executablePath();
try {
  for (const layout of layouts) {
    const { viewport } = layout;
    const result = report.sizes[`${viewport.width}x${viewport.height}`] = {};
    try {
      await runLayout(browser, layout, result);
    } catch (error) {
      result.error = String(error.stack ?? error);
    }
  }
} finally {
  await browser.close();
  report.endedUtc = new Date().toISOString();
  await writeFile(resolve(output, 'r1-a5-browser.json'), `${JSON.stringify(report, null, 2)}\n`);
}

for (const [layout, result] of Object.entries(report.sizes)) {
  if (result.error) {
    console.error(layout, result.error);
    process.exitCode = 2;
    continue;
  }
  const moved = result.wheel.filter(row => !row.sameTile);
  const reachable = moved.filter(row => sameTile(row.previousTile, row.bestTile));
  const dragPass = result.dragFromNoSelection.passed && result.dragFromSelection.passed;
  const clickPass = result.singleClick.passed && result.clickAfterDrag.passed;
  const locatePass = result.locateFromOverview.passed && result.locateFromZoomed.passed;
  console.log(`${layout} wheelMoved=${moved.length}/${result.wheel.length} reachableWheelFailures=${reachable.length} drag=${dragPass} click=${clickPass} locate=${locatePass} teleport=${result.teleport.passed}`);
  if (!process.exitCode && (moved.length || !dragPass || !clickPass || !locatePass || !result.teleport.passed)) process.exitCode = 1;
}
