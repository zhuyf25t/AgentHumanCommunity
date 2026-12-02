// Run from the frozen checkout against a real LAN server: node scripts/qa/065v11-mobile-map.mjs <origin> <evidence-dir>
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [origin, output] = process.argv.slice(2);
assert(origin && output, 'Provide the LAN origin and evidence directory');
const { chromium, expect: defaultExpect } = createRequire(resolve('frontend/package.json'))('@playwright/test');
const expect = defaultExpect.configure({ timeout: 12000 });
const phone = { width: 390, height: 844 };
const report = { product: '88fa3031577c73002a1cbe15104307bbab615936', origin, startedUtc: new Date().toISOString() };
const coordinate = ({ x, y }) => `(${x}, ${y})`;
const equal = (a, b) => a?.x === b?.x && a?.y === b?.y;
const map = page => page.getByRole('dialog', { name: '大地图' });
const action = (page, name) => map(page).getByRole('button', { name, exact: true });
const press = (locator, touch) => touch ? locator.tap() : locator.click();
const byPath = (response, suffix) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/${suffix}`;
const shot = (page, label) => page.screenshot({ path: resolve(output, `v11-map-${label}.png`) });

async function settle(page) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
}

async function waitZoom(page, zoom) {
  await expect(map(page).locator('header > span')).toContainText(`缩放 ${zoom.toFixed(2)}×`);
  await settle(page);
}

async function show(page, touch) {
  await press(page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ }), touch);
  await expect(page.getByTestId('big-map-canvas')).toBeVisible();
  await settle(page);
}

async function hide(page, touch) {
  await press(action(page, '关闭'), touch);
  await expect(map(page)).toBeHidden();
}

async function register(page, touch) {
  const handle = `v11map_${randomUUID().replaceAll('-', '').slice(0, 9)}`;
  await page.goto('/register');
  await page.getByTestId('auth-email').fill(`${handle}@example.invalid`);
  await page.getByTestId('auth-handle').fill(handle);
  await page.getByTestId('auth-password').fill(randomUUID());
  const [response] = await Promise.all([
    page.waitForResponse(reply => byPath(reply, 'identity/register')),
    press(page.getByTestId('auth-submit'), touch),
  ]);
  assert.equal(response.status(), 200);
  await expect(page.getByTestId('connection-state')).toHaveText('已连接');
  const coords = page.getByTestId('minimap-coords');
  await expect(coords).toHaveText(/^\(\d+, \d+\)$/);
  const [x, y] = (await coords.textContent()).match(/\d+/g).map(Number);
  return { handle, spawn: { x, y } };
}

async function snapshot(page) {
  return page.getByTestId('big-map-viewport').evaluate(viewport => {
    const surface = viewport.querySelector('[data-testid="big-map-surface"]');
    const canvas = surface.querySelector('canvas');
    const header = viewport.closest('section').querySelector('header > span').textContent.trim().replaceAll(/\s+/g, ' ');
    const rect = element => {
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      innerWidth, innerHeight, pointerCoarse: matchMedia('(pointer: coarse)').matches,
      zoom: Number(/缩放\s+(\d+\.\d+)×/.exec(header)?.[1]), header,
      viewport: { ...rect(viewport), width: viewport.clientWidth, height: viewport.clientHeight },
      surface: rect(surface), map: { width: canvas.width, height: canvas.height },
      player: rect(surface.querySelector('span[title="你"]')),
      selected: rect(surface.querySelector('[data-testid="big-map-selected"]')),
      scroll: { x: viewport.scrollLeft, y: viewport.scrollTop },
      maxScroll: { x: viewport.scrollWidth - viewport.clientWidth, y: viewport.scrollHeight - viewport.clientHeight },
    };
  });
}

const middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
function project(state, point) {
  return { x: Math.floor((point.x - state.surface.x) * state.map.width / state.surface.width),
    y: Math.floor((point.y - state.surface.y) * state.map.height / state.surface.height) };
}

function centered(state, marker, target) {
  assert(state[marker], `Missing ${marker} map marker`);
  const midpoint = middle(state[marker]);
  const origin = middle(state.viewport);
  const delta = { x: midpoint.x - origin.x, y: midpoint.y - origin.y };
  const tile = project(state, midpoint);
  return { tile, delta, passed: equal(tile, target) && Math.abs(delta.x) <= 1 && Math.abs(delta.y) <= 1 };
}

async function watchOpens(page) {
  await page.evaluate(() => {
    const frames = [];
    let old = '';
    let watch;
    function sample() {
      const header = document.querySelector('[data-testid="big-map"] header > span');
      if (header) {
        const text = header.textContent.trim().replaceAll(/\s+/g, ' ');
        if (text !== old) frames.push({ timeMs: performance.now(), text });
        old = text;
      } else old = '';
      watch = requestAnimationFrame(sample);
    }
    watch = requestAnimationFrame(sample);
    window.collectMapOpeningFrames = () => {
      cancelAnimationFrame(watch);
      return frames;
    };
  });
}

async function tapTile(page, state, target) {
  const point = {
    x: Math.round(state.surface.x + state.surface.width * (target.x + 0.5) / state.map.width),
    y: Math.round(state.surface.y + state.surface.height * (target.y + 0.5) / state.map.height),
  };
  assert.deepEqual(project(state, point), target);
  const events = ['pointerdown', 'pointerup', 'click'];
  await page.getByTestId('big-map-viewport').evaluate((viewport, names) => {
    window.mapTapEvents = [];
    for (const type of names) {
      viewport.addEventListener(type, event => window.mapTapEvents.push({
        type, trusted: event.isTrusted, pointerType: event.pointerType,
        target: event.target.closest('[data-testid]')?.getAttribute('data-testid'),
      }), { capture: true, once: true });
    }
  }, events);
  await page.touchscreen.tap(point.x, point.y);
  await expect(page.getByTestId('selected-label')).toContainText(coordinate(target));
  await expect(page.getByTestId('coord-x')).toHaveValue(String(target.x));
  await expect(page.getByTestId('coord-y')).toHaveValue(String(target.y));
  const received = await page.evaluate(() => window.mapTapEvents);
  assert(events.every(type => received.some(event => event.type === type && event.trusted
    && event.pointerType === 'touch' && event.target === 'big-map-surface')), 'Expected trusted touch events on the map');
  return { point, target, selected: await page.getByTestId('selected-label').textContent(), events: received };
}

async function swipe(page, point) {
  const session = await page.context().newCDPSession(page);
  const send = (type, x, y) => session.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  try {
    await send('touchStart', point.x, point.y);
    for (let i = 1; i <= 8; i++) await send('touchMove', point.x - i * 11, point.y - i * 8);
    await send('touchEnd');
    await settle(page);
  } finally { await session.detach(); }
}

async function mobile(page, result) {
  result.player = await register(page, true);
  await watchOpens(page);
  await show(page, true);
  await waitZoom(page, 3);
  const initial = await snapshot(page);
  result.initial = { state: initial, center: centered(initial, 'player', result.player.spawn) };
  assert.equal(initial.innerWidth, phone.width);
  assert.equal(initial.innerHeight, phone.height);
  assert.equal(initial.pointerCoarse, true);
  assert(initial.header.includes('拖动平移 · 点按选目的地 · 用 +/− 缩放'));
  assert(result.initial.center.passed, 'Initial player marker should be centered');
  await shot(page, 'phone-initial');

  result.tap = await tapTile(page, initial, { x: 62, y: 35 });
  await shot(page, 'phone-tap');

  await action(page, '缩小').tap();
  await waitZoom(page, 2.4);
  const beforeSwipe = await snapshot(page);
  await swipe(page, middle(beforeSwipe.viewport));
  const afterSwipe = await snapshot(page);
  assert(Math.abs(afterSwipe.scroll.x - beforeSwipe.scroll.x) > 10, 'The swipe should leave the map scrolled before reopening');
  await expect(page.getByTestId('selected-label')).toContainText(coordinate(result.tap.target));
  result.beforeReopen = { beforeSwipe, afterSwipe };

  await hide(page, true);
  await show(page, true);
  await waitZoom(page, 3);
  const reopened = await snapshot(page);
  result.reopened = { state: reopened, center: centered(reopened, 'player', result.player.spawn) };
  assert(result.reopened.center.passed, 'Reopening after pan/zoom should center on the player');
  await expect(page.getByTestId('selected-label')).toContainText('未选择');
  await shot(page, 'phone-reopened');

  const target = { x: 60, y: 35 };
  assert(!equal(result.player.spawn, target), 'Teleport target must differ from spawn');
  await page.getByTestId('coord-x').fill(String(target.x));
  await page.getByTestId('coord-y').fill(String(target.y));
  await action(page, '定位').tap();
  await expect(page.getByTestId('selected-label')).toContainText(coordinate(target));
  await waitZoom(page, 3);
  const located = await snapshot(page);
  result.locate = { target, state: located, center: centered(located, 'selected', target) };
  assert(result.locate.center.passed, 'Locate should center the selected tile');
  await shot(page, 'phone-located');

  const confirm = page.getByTestId('teleport-confirm');
  await expect(confirm).toBeEnabled();
  const [response] = await Promise.all([page.waitForResponse(reply => byPath(reply, 'world/teleport')), confirm.tap()]);
  const reply = await response.json();
  result.teleport = { status: response.status(), payload: response.request().postDataJSON(), serverTile: reply.avatar?.tile };
  assert.equal(response.status(), 200);
  assert.deepEqual(result.teleport.payload, { target });
  assert.deepEqual(result.teleport.serverTile, target);
  await expect(map(page)).toBeHidden();
  const hud = page.getByTestId('minimap-coords');
  await expect(hud).toHaveText(coordinate(target));
  result.teleport.hudAt390 = { text: await hud.textContent(), visible: await hud.isVisible() };

  await show(page, true);
  await waitZoom(page, 3);
  const landed = await snapshot(page);
  result.afterTeleportReopen = { state: landed, center: centered(landed, 'player', target) };
  assert(result.afterTeleportReopen.center.passed, 'Post-teleport reopen should center on the new tile');
  result.openingFrames = await page.evaluate(() => window.collectMapOpeningFrames());
  await shot(page, 'phone-arrived');

  await hide(page, true);
  await page.setViewportSize({ width: 680, height: phone.height });
  await expect(hud).toBeVisible();
  await expect(hud).toHaveText(coordinate(target));
  result.teleport.visibleHudInSameSession = { viewport: page.viewportSize(), text: await hud.textContent() };
  await shot(page, 'visible-hud');
  result.passed = true;
}

async function desktop(page, result) {
  result.player = await register(page, false);
  result.widths = [];
  for (const width of [639, 640, 641, 673, 674, 1440]) {
    await page.setViewportSize({ width, height: phone.height });
    await show(page, false);
    const state = await snapshot(page);
    const expectedForBrowserWidth = width < 640 ? 3 : 1;
    const expectedForMapWidth = state.viewport.width < 640 ? 3 : 1;
    const center = state.zoom === 3 ? centered(state, 'player', result.player.spawn) : null;
    result.widths.push({ width, state, center, expectedForBrowserWidth, expectedForMapWidth,
      matchesBrowserCutoff: state.zoom === expectedForBrowserWidth, matchesMapCutoff: state.zoom === expectedForMapWidth });
    if (width === 640 || width === 674) await shot(page, `desktop-${width}`);
    await hide(page, false);
  }
  result.passed = result.widths.every(item => item.matchesBrowserCutoff);
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.AHC_A5_CHROMIUM, headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-unsafe-swiftshader'] });
report.chromium = browser.version();
try {
  for (const [key, run, settings] of [
    ['phone', mobile, { viewport: phone, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }],
    ['desktop', desktop, { viewport: { width: 1440, height: phone.height } }],
  ]) {
    const result = report[key] = {};
    const context = await browser.newContext({ baseURL: origin, ...settings });
    try {
      await run(await context.newPage(), result);
      console.log(`${key} passed=${result.passed}`);
      if (!result.passed && !process.exitCode) process.exitCode = 1;
    } catch (error) {
      result.error = String(error.stack ?? error);
      console.error(key, result.error);
      process.exitCode = 2;
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  report.endedUtc = new Date().toISOString();
  await writeFile(resolve(output, 'v11-map-results.json'), `${JSON.stringify(report, null, 2)}\n`);
}
