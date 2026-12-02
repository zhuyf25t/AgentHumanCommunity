// Run from the frozen checkout. Usage: node <this file> <origin> <artifact directory>.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [origin, output] = process.argv.slice(2);
assert(origin && output, 'Provide the LAN origin and evidence directory');
const { chromium, expect: defaultExpect } = createRequire(resolve('frontend/package.json'))('@playwright/test');
const expect = defaultExpect.configure({ timeout: 12000 });
const insideDirections = [...Array(9).fill(-1), ...Array(9).fill(1)];
const cases = [
  { viewport: { width: 1440, height: 900 }, nearEdge: { x: 23, y: 13 }, wheels: [
    { id: 'interior', cursor: { x: 851, y: 358 }, directions: insideDirections },
    { id: 'lower-right', cursor: { x: 1184, y: 777 }, directions: [-1, -1] },
    { id: 'upper-left', cursor: { x: 256, y: 95 }, directions: [-1, -1], repeat: 3 },
  ] },
  { viewport: { width: 1366, height: 768 }, nearEdge: { x: 28, y: 13 }, wheels: [
    { id: 'interior', cursor: { x: 791, y: 306 }, directions: insideDirections },
    { id: 'lower-right', cursor: { x: 1063, y: 650 }, directions: [-1, -1] },
    { id: 'upper-left', cursor: { x: 303, y: 90 }, directions: [-1, -1] },
  ] },
  { viewport: { width: 390, height: 844 }, nearEdge: { x: 17, y: 26 }, touch: true },
];
const match = (a, b) => a?.x === b?.x && a?.y === b?.y;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pair = (x, y) => ({ x, y });
const tileString = ({ x, y }) => `(${x}, ${y})`;
const rounded = value => Math.round(value * 100) / 100;
const report = { origin, startedUtc: new Date().toISOString(), sizes: {}, browserStyleOverride: false };
const save = () => writeFile(resolve(output, 'r3-a5-controls.json'), `${JSON.stringify(report, null, 2)}\n`);

async function register(page) {
  const handle = `r2a5_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  await page.goto('/register');
  await page.getByTestId('auth-email').fill(`${handle}@example.invalid`);
  await page.getByTestId('auth-handle').fill(handle);
  await page.getByTestId('auth-password').fill(randomUUID());
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/identity/register'
      && response.request().method() === 'POST'),
    page.getByTestId('auth-submit').click(),
  ]);
  assert.equal(response.status(), 200);
  await expect(page.getByTestId('connection-state')).toHaveText('已连接');
  await expect(page.getByTestId('minimap-coords')).toHaveText(/^\(\d+, \d+\)$/);
  return { handle, spawn: await page.getByTestId('minimap-coords').textContent() };
}

const dialog = page => page.getByRole('dialog', { name: '大地图' });
const exactButton = (page, name) => dialog(page).getByRole('button', { name, exact: true });
const press = (locator, touch) => touch ? locator.tap() : locator.click();

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function verifyZoom(page, zoom) {
  await expect(dialog(page).locator('header > span')).toContainText(`缩放 ${zoom.toFixed(2)}×`);
  await settle(page);
}

async function open(page) {
  await page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ }).click();
  await expect(page.getByTestId('big-map-canvas')).toBeVisible();
  await verifyZoom(page, 1);
}

async function reopen(page) {
  await exactButton(page, '关闭').click();
  await expect(dialog(page)).toBeHidden();
  await open(page);
}

async function measure(page) {
  return page.getByTestId('big-map-viewport').evaluate(viewport => {
    const surface = viewport.querySelector('[data-testid="big-map-surface"]');
    const canvas = surface.querySelector('canvas');
    const rect = element => {
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      timeMs: performance.now(),
      zoomText: viewport.closest('section').querySelector('header > span').textContent.trim().replaceAll(/\s+/g, ' '),
      viewport: { ...rect(viewport), width: viewport.clientWidth, height: viewport.clientHeight },
      outer: { width: viewport.offsetWidth, height: viewport.offsetHeight },
      gutter: { vertical: viewport.offsetWidth - viewport.clientWidth, horizontal: viewport.offsetHeight - viewport.clientHeight },
      browserStyle: { scrollbarWidth: getComputedStyle(viewport).scrollbarWidth,
        webkitScrollbarDisplay: getComputedStyle(viewport, '::-webkit-scrollbar').display },
      surface: rect(surface),
      scroll: { x: viewport.scrollLeft, y: viewport.scrollTop },
      range: { x: viewport.scrollWidth - viewport.clientWidth, y: viewport.scrollHeight - viewport.clientHeight },
      map: { width: canvas.width, height: canvas.height },
      selected: rect(surface.querySelector('[data-testid="big-map-selected"]')),
      me: rect(surface.querySelector('span[title="你"]')),
    };
  });
}

function projected(metrics, cursor) {
  return pair((cursor.x - metrics.surface.x) / metrics.surface.width * metrics.map.width,
    (cursor.y - metrics.surface.y) / metrics.surface.height * metrics.map.height);
}

function wheelAxis(axis, dimension, tile, previous, after, cursor) {
  const step = after.surface[dimension] / after.map[dimension];
  const unscrolledSurface = after.surface[axis] + after.scroll[axis];
  const relativeOrigin = unscrolledSurface - cursor[axis];
  const ideal = relativeOrigin + previous * step;
  const best = clamp(ideal, 0, after.range[axis]);
  const firstInteger = Math.max(0, Math.ceil(relativeOrigin + tile * step - 1e-8));
  const lastInteger = Math.min(after.range[axis], Math.ceil(relativeOrigin + (tile + 1) * step - 1e-8) - 1);
  const integerChoices = [...new Set([Math.floor(best), Math.ceil(best)])].map(scroll => ({
    scroll, distanceToBest: Math.abs(scroll - best),
    tile: Math.floor((scroll - relativeOrigin) / step), preserves: scroll >= firstInteger && scroll <= lastInteger,
  }));
  const minimumDistance = Math.min(...integerChoices.map(choice => choice.distanceToBest));
  return {
    ideal: rounded(ideal), best: rounded(best), actual: after.scroll[axis], range: after.range[axis],
    residual: rounded(after.scroll[axis] - best), clampRequired: Math.abs(ideal - best) > 0.5,
    tileCanStayAtIntegerScroll: firstInteger <= lastInteger,
    integerTileInterval: firstInteger <= lastInteger ? [firstInteger, lastInteger] : null,
    integerChoices, closestIntegerChoices: integerChoices.filter(choice => Math.abs(choice.distanceToBest - minimumDistance) < 1e-8),
  };
}

async function exactWheel(page, configuration) {
  const evidence = [];
  const { cursor, directions } = configuration;
  let zoom = 1;
  for (const direction of directions) {
    const before = await measure(page);
    const oldProjection = projected(before, cursor);
    const oldTile = pair(Math.floor(oldProjection.x), Math.floor(oldProjection.y));
    await page.mouse.move(cursor.x, cursor.y);
    await page.mouse.wheel(0, direction * 120);
    const next = clamp(direction < 0 ? zoom * 1.25 : zoom / 1.25, 1, 6);
    await verifyZoom(page, next);
    const after = await measure(page);
    const newProjection = projected(after, cursor);
    const newTile = pair(Math.floor(newProjection.x), Math.floor(newProjection.y));
    const axes = {
      x: wheelAxis('x', 'width', oldTile.x, oldProjection.x, after, cursor),
      y: wheelAxis('y', 'height', oldTile.y, oldProjection.y, after, cursor),
    };
    const closestIntegerPairs = axes.x.closestIntegerChoices.flatMap(x => axes.y.closestIntegerChoices.map(y => ({
      scroll: pair(x.scroll, y.scroll), tile: pair(x.tile, y.tile), preserved: x.preserves && y.preserves,
    })));
    evidence.push({
      cursor, direction, from: rounded(zoom), to: rounded(next), oldTile, newTile, preserved: match(oldTile, newTile),
      closestIntegerPairs, anyClosestPreserves: closestIntegerPairs.some(choice => choice.preserved),
      axes, before, after,
    });
    zoom = next;
  }
  return evidence;
}

async function verifyIntegerChoices(page, row) {
  if (row.preserved || !row.axes.x.tileCanStayAtIntegerScroll || !row.axes.y.tileCanStayAtIntegerScroll) return;
  const viewport = page.getByTestId('big-map-viewport');
  const scrollTo = scroll => viewport.evaluate((element, position) => {
    element.scrollLeft = position.x;
    element.scrollTop = position.y;
  }, scroll);
  row.observedClosestIntegerPairs = [];
  for (const choice of row.closestIntegerPairs) {
    await scrollTo(choice.scroll);
    const data = await measure(page);
    const underPointer = projected(data, row.cursor);
    const tile = pair(Math.floor(underPointer.x), Math.floor(underPointer.y));
    row.observedClosestIntegerPairs.push({ scroll: data.scroll, tile, preserves: match(tile, row.oldTile) });
  }
  await scrollTo(row.after.scroll);
}

async function centerEvidence(page, marker) {
  const data = await measure(page);
  const outline = data[marker];
  assert(outline, `Missing ${marker} marker`);
  const x = outline.x + outline.width / 2 - (data.viewport.x + data.viewport.width / 2);
  const y = outline.y + outline.height / 2 - (data.viewport.y + data.viewport.height / 2);
  const axis = (delta, name) => ({
    delta: rounded(delta), actual: data.scroll[name], max: data.range[name],
    requiredScroll: rounded(data.scroll[name] + delta),
    residual: rounded(data.scroll[name] - clamp(data.scroll[name] + delta, 0, data.range[name])),
    canCenter: data.scroll[name] + delta >= 0 && data.scroll[name] + delta <= data.range[name],
  });
  const tile = projected(data, pair(outline.x + outline.width / 2, outline.y + outline.height / 2));
  return { x: axis(x, 'x'), y: axis(y, 'y'), markerTile: pair(Math.floor(tile.x), Math.floor(tile.y)) };
}

const nearestCenter = evidence => Math.max(Math.abs(evidence.x.residual), Math.abs(evidence.y.residual)) <= 1;

async function locate(page, settings, target, expectation) {
  await dialog(page).getByTestId('coord-x').fill(String(target.x));
  await dialog(page).getByTestId('coord-y').fill(String(target.y));
  await press(exactButton(page, '定位'), settings.touch);
  await verifyZoom(page, 3);
  const selection = await page.getByTestId('selected-label').textContent();
  const center = await centerEvidence(page, 'selected');
  const walkable = await page.getByTestId('teleport-confirm').isEnabled();
  const clippingAsExpected = expectation === 'centerable'
    ? center.x.canCenter && center.y.canCenter
    : !center.x.canCenter && !center.y.canCenter && (expectation === 'start'
      ? center.x.actual === 0 && center.y.actual === 0
      : center.x.actual === center.x.max && center.y.actual === center.y.max);
  return {
    target, expectation, selection, center, walkable,
    passed: selection.includes(tileString(target)) && match(center.markerTile, target) && walkable
      && clippingAsExpected && nearestCenter(center),
  };
}

async function panHorizontally(page, me) {
  const actualWheels = [];
  for (const deltaX of [120, -120]) {
    await me.click();
    await verifyZoom(page, 3);
    const before = await measure(page);
    const cursor = pair(Math.round(before.viewport.x + before.viewport.width / 2),
      Math.round(before.viewport.y + before.viewport.height / 2));
    await page.mouse.move(cursor.x, cursor.y);
    await page.getByTestId('big-map-viewport').evaluate(viewport => {
      window.r3A5Wheel = null;
      viewport.addEventListener('wheel', event => setTimeout(() => {
        window.r3A5Wheel = {
          deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode,
          trusted: event.isTrusted, prevented: event.defaultPrevented,
        };
      }, 0), { capture: true, passive: true, once: true });
    });
    await page.mouse.wheel(deltaX, 0);
    await page.waitForFunction(() => window.r3A5Wheel !== null);
    await settle(page);
    const event = await page.evaluate(() => window.r3A5Wheel);
    const after = await measure(page);
    const intendedScroll = clamp(before.scroll.x + deltaX, 0, before.range.x);
    actualWheels.push({
      deltaX, cursor, event, intendedScroll, before, after,
      passed: event.trusted && event.deltaX === deltaX && event.deltaY === 0
        && Math.abs(after.scroll.x - intendedScroll) <= 1 && Math.abs(after.scroll.y - before.scroll.y) <= 1
        && after.zoomText === before.zoomText,
    });
  }
  return { actualWheels, passed: actualWheels.every(wheel => wheel.passed) };
}

async function controls(page, settings, result) {
  result.player = await register(page);
  await open(page);
  const heading = dialog(page).locator('header > span');
  const desktopPrefix = '滚轮缩放 · 拖动平移 · 点击选目的地 · Esc 关闭';
  const touchPrefix = '拖动平移 · 点按选目的地 · 用 +/− 缩放';
  const text = (await heading.innerText()).trim().replaceAll(/\s+/g, ' ');
  const pointerCoarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  const expectedHint = `${settings.touch ? touchPrefix : desktopPrefix} · 缩放 1.00×`;
  result.hint = { text, expected: expectedHint, pointerCoarse, passed: text === expectedHint && pointerCoarse === Boolean(settings.touch) };
  result.unmodifiedViewport = await measure(page);
  if (settings.touch) await page.screenshot({ path: resolve(output, 'r3-a5-touch-hint.png') });
  if (settings.wheels) {
    result.exactWheel = {};
    for (const configuration of settings.wheels) {
      const results = result.exactWheel[configuration.id] = [];
      for (let attempt = 0; attempt < (configuration.repeat ?? 1); attempt++) {
        const observed = await exactWheel(page, configuration);
        if (settings.viewport.width === 1440 && configuration.id === 'upper-left') {
          await verifyIntegerChoices(page, observed.at(-1));
        }
        results.push(observed);
        await reopen(page);
      }
    }
  }

  const plus = exactButton(page, '放大');
  const minus = exactButton(page, '缩小');
  const minimumDisabled = await minus.isDisabled();
  await press(plus, settings.touch);
  await verifyZoom(page, 1.25);
  const minusEnabled = await minus.isEnabled();
  await press(minus, settings.touch);
  await verifyZoom(page, 1);
  const minimumRestored = await minus.isDisabled();
  result.zoomControls = { minimumDisabled, minusEnabled, minimumRestored,
    passed: minimumDisabled && minusEnabled && minimumRestored };

  result.locate = await locate(page, settings, pair(60, 35), 'centerable');
  result.nearEdge = await locate(page, settings, settings.nearEdge, 'centerable');
  result.topLeft = await locate(page, settings, pair(2, 2), 'start');
  result.bottomRight = await locate(page, settings, pair(98, 73), 'end');

  await reopen(page);
  const me = page.getByTestId('big-map-me');
  const [x, y] = result.player.spawn.match(/\d+/g).map(Number);
  await press(me, settings.touch);
  await verifyZoom(page, 3);
  const firstCenter = await centerEvidence(page, 'me');
  const displacedScroll = await page.getByTestId('big-map-viewport').evaluate(element => {
    element.scrollBy(-85, -50);
    return { x: element.scrollLeft, y: element.scrollTop };
  });
  await press(me, settings.touch);
  await verifyZoom(page, 3);
  const secondCenter = await centerEvidence(page, 'me');
  result.recenter = {
    playerTile: pair(x, y), firstCenter, displacedScroll, secondCenter,
    passed: match(firstCenter.markerTile, pair(x, y)) && match(secondCenter.markerTile, pair(x, y))
      && nearestCenter(firstCenter) && nearestCenter(secondCenter),
  };
  if (!settings.touch) result.horizontal = await panHorizontally(page, me);
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.AHC_A5_CHROMIUM, headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-unsafe-swiftshader'],
});
report.chromium = browser.version();
try {
  for (const settings of cases) {
    const { width, height } = settings.viewport;
    const result = report.sizes[`${width}x${height}`] = {};
    const context = await browser.newContext({ baseURL: origin, viewport: settings.viewport,
      isMobile: Boolean(settings.touch), hasTouch: Boolean(settings.touch) });
    try {
      await controls(await context.newPage(), settings, result);
      const checks = ['hint', 'zoomControls', 'locate', 'nearEdge', 'topLeft', 'bottomRight', 'recenter', 'horizontal']
        .filter(check => result[check]);
      console.log(`${width}x${height} ${checks.map(check => `${check}=${result[check].passed}`).join(' ')}`);
      if (!process.exitCode && checks.some(check => !result[check].passed)) process.exitCode = 1;
    } catch (error) {
      result.error = String(error.stack ?? error);
      console.error(result.error);
      process.exitCode = 2;
    } finally {
      await context.close();
    }
    await save();
  }
} finally {
  await browser.close();
  report.endedUtc = new Date().toISOString();
  await save();
}
