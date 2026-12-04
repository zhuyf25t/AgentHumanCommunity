// Chromium headless shell only. Run with the frozen checkout as cwd: node <this file> <origin> <evidence-dir>.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const [origin, output] = process.argv.slice(2);
assert(origin && output, 'Provide origin and evidence directory');
const { chromium, expect: defaultExpect } = createRequire(resolve('frontend/package.json'))('@playwright/test');
const expect = defaultExpect.configure({ timeout: 12000 });
const viewport = { width: 390, height: 844 };
const report = { product: '7d356927863a03298bfd72d4e62c5532009f5483', origin, viewport, startedUtc: new Date().toISOString(), opens: [] };
const popup = page => page.getByRole('dialog', { name: '大地图' });
const openButton = page => page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ });
const button = (page, name) => popup(page).getByRole('button', { name, exact: true });
const xy = ({ x, y }) => `(${x}, ${y})`;
const isPost = (response, suffix) => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/v1/${suffix}`;

async function ready(page) {
  await expect(page.getByTestId('connection-state')).toHaveText('已连接');
  const hud = page.getByTestId('minimap-coords');
  await expect(hud).toHaveText(/^\(\d+, \d+\)$/);
  const [x, y] = (await hud.textContent()).match(/\d+/g).map(Number);
  return { x, y };
}

async function instrument(page) {
  await page.evaluate(() => {
    window.mapOpeningProbe = { frames: [], clicks: [] };
    document.addEventListener('click', event => {
      const target = event.target.closest('button');
      if (target?.closest('[data-testid="action-bar"]') && target.textContent.includes('穿越')) {
        window.mapOpeningProbe.clicks.push({ trusted: event.isTrusted, pointerType: event.pointerType, time: event.timeStamp });
      }
    }, true);
    function observe(frameTime) {
      const overlay = document.querySelector('[data-testid="big-map"]');
      const picture = overlay?.querySelector('[data-testid="big-map-viewport"]');
      const surface = picture?.querySelector('[data-testid="big-map-surface"]');
      const marker = surface?.querySelector('span[title="你"]');
      const canvas = surface?.querySelector('canvas');
      const result = { frameTime, overlay: Boolean(overlay), innerWidth, innerHeight };
      if (overlay) result.title = overlay.querySelector('header > span')?.textContent.trim().replaceAll(/\s+/g, ' ');
      if (picture && surface && marker && canvas) {
        const v = picture.getBoundingClientRect();
        const s = surface.getBoundingClientRect();
        const m = marker.getBoundingClientRect();
        const mx = m.x + m.width / 2, my = m.y + m.height / 2;
        result.delta = { x: mx - v.x - picture.clientWidth / 2, y: my - v.y - picture.clientHeight / 2 };
        result.tile = { x: Math.floor((mx - s.x) * canvas.width / s.width), y: Math.floor((my - s.y) * canvas.height / s.height) };
        result.terrain = { width: s.width, height: s.height, pixelsPerTile: s.width / canvas.width };
        result.scroll = { x: picture.scrollLeft, y: picture.scrollTop };
      }
      window.mapOpeningProbe.frames.push(result);
      requestAnimationFrame(observe);
    }
    requestAnimationFrame(observe);
  });
}

async function withFrames(session, action) {
  let done = false;
  const pump = (async () => {
    while (!done) {
      await session.send('HeadlessExperimental.beginFrame');
      await pause(16);
    }
  })();
  try { return await action(); }
  finally {
    done = true;
    await pump;
  }
}

async function frameOpen(page, controlled, label, target) {
  const trigger = openButton(page);
  const box = await withFrames(controlled, async () => {
    await expect(trigger).toBeVisible();
    return await trigger.boundingBox();
  });
  assert(box, 'Missing map trigger');
  const baseline = await controlled.send('HeadlessExperimental.beginFrame', { screenshot: { format: 'png' } });
  if (baseline.screenshotData) await writeFile(resolve(output, `rev4-map-frame-${label}-closed.png`), Buffer.from(baseline.screenshotData, 'base64'));
  await page.evaluate(() => { window.mapOpeningProbe = { frames: [], clicks: [] }; });
  // Chromium can acknowledge the touch only after drawing a frame. Start the tap before sending frame
  // requests and track it to completion while recording every intermediate frame, including closed ones.
  let tapDone = false;
  let tapError;
  let mapFramesCount = 0;
  void page.touchscreen.tap(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2))
    .catch(error => { tapError = error; }).finally(() => { tapDone = true; });
  const observed = [];
  const result = { label, target, brackets: observed };
  report.opens.push(result);
  for (let number = 1; number <= 20; number++) {
    const before = await page.evaluate(() => window.mapOpeningProbe.frames.length);
    const captured = await controlled.send('HeadlessExperimental.beginFrame', { screenshot: { format: 'png' } });
    const frames = await page.evaluate(i => window.mapOpeningProbe.frames.slice(i), before);
    const firstWithMap = frames.find(frame => frame.overlay);
    mapFramesCount += frames.filter(frame => frame.overlay).length;
    let screenshot;
    if (captured.screenshotData && (number <= 3 || (!result.firstDrawWithMap && firstWithMap))) {
      screenshot = `rev4-map-frame-${label}-${number}.png`;
      await writeFile(resolve(output, screenshot), Buffer.from(captured.screenshotData, 'base64'));
    }
    if (!result.firstDrawWithMap && captured.hasDamage && captured.screenshotData && firstWithMap) {
      result.firstDrawWithMap = { number, screenshot, sample: firstWithMap };
    }
    observed.push({ number, hasDamage: captured.hasDamage, screenshot, frames });
    if (tapDone && result.firstDrawWithMap && mapFramesCount >= 7) break;
    await pause(16);
  }
  if (tapError) throw tapError;
  assert(tapDone, 'Touch did not complete within 20 controlled frames');
  const browserEvents = await page.evaluate(() => window.mapOpeningProbe);
  result.clicks = browserEvents.clicks;
  result.frames = browserEvents.frames;
  const mapFrames = result.frames.filter(frame => frame.overlay);
  assert(result.clicks.some(event => event.trusted && event.pointerType === 'touch'), 'Map should open from a trusted touch click');
  assert(result.firstDrawWithMap && mapFrames.length, 'Expected a composited frame containing the opened map');
  result.passed = mapFrames.every(frame => frame.title?.includes('缩放 3.00×') && frame.tile?.x === target.x && frame.tile?.y === target.y
    && Math.abs(frame.delta?.x) <= 1 && Math.abs(frame.delta?.y) <= 1);
  console.log(`${label} first-map-draw=${result.firstDrawWithMap.number} map-frames=${mapFrames.length} passed=${result.passed}`);
  await withFrames(controlled, () => expect(page.getByTestId('big-map-canvas')).toBeVisible());
}

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.AHC_A5_CHROMIUM, headless: true,
  ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--enable-unsafe-swiftshader', '--run-all-compositor-stages-before-draw'] });
report.chromium = browser.version();
try {
  const context = await browser.newContext({ baseURL: origin, viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const seed = await context.newPage();
  const handle = `rev4m_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
  await seed.goto('/register');
  await seed.getByTestId('auth-email').fill(`${handle}@example.invalid`);
  await seed.getByTestId('auth-handle').fill(handle);
  await seed.getByTestId('auth-password').fill(randomUUID());
  const [reg] = await Promise.all([seed.waitForResponse(reply => isPost(reply, 'identity/register')), seed.getByTestId('auth-submit').tap()]);
  assert.equal(reg.status(), 200);
  await ready(seed);
  const seedSession = await context.newCDPSession(seed);
  const { targetInfo } = await seedSession.send('Target.getTargetInfo');
  assert(targetInfo.browserContextId, 'Missing browser context id');
  const browserSession = await browser.newBrowserCDPSession();
  const pagePromise = context.waitForEvent('page');
  await browserSession.send('Target.createTarget', { url: 'about:blank', browserContextId: targetInfo.browserContextId,
    width: viewport.width, height: viewport.height, enableBeginFrameControl: true });
  const page = await pagePromise;
  const controlled = await context.newCDPSession(page);
  await seed.close();
  const spawn = await withFrames(controlled, async () => {
    await page.goto('/');
    const tile = await ready(page);
    await instrument(page);
    return tile;
  });
  report.player = { handle, spawn };
  await frameOpen(page, controlled, 'initial', spawn);
  await withFrames(controlled, async () => {
    await button(page, '缩小').tap();
    await expect(popup(page).locator('header > span')).toContainText('缩放 2.40×');
    await page.getByTestId('big-map-viewport').evaluate(element => element.scrollBy(70, 25));
    await button(page, '关闭').tap();
    await expect(popup(page)).toBeHidden();
  });
  await frameOpen(page, controlled, 'reopened', spawn);
  const target = { x: 62, y: 35 };
  assert.notDeepEqual(spawn, target);
  report.teleport = await withFrames(controlled, async () => {
    await page.getByTestId('coord-x').fill(String(target.x));
    await page.getByTestId('coord-y').fill(String(target.y));
    await button(page, '定位').tap();
    await expect(page.getByTestId('selected-label')).toContainText(xy(target));
    const [response] = await Promise.all([page.waitForResponse(reply => isPost(reply, 'world/teleport')),
      page.getByTestId('teleport-confirm').tap()]);
    const tile = (await response.json()).avatar?.tile;
    assert.equal(response.status(), 200);
    assert.deepEqual(tile, target);
    await expect(popup(page)).toBeHidden();
    await expect(page.getByTestId('minimap-coords')).toHaveText(xy(target));
    return { status: response.status(), tile };
  });
  await frameOpen(page, controlled, 'arrived', target);
  report.passed = report.opens.every(open => open.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.error = String(error.stack ?? error);
  console.error(report.error);
  process.exitCode = 2;
} finally {
  await browser.close();
  report.endedUtc = new Date().toISOString();
  await writeFile(resolve(output, 'rev4-map-firstframe.json'), `${JSON.stringify(report, null, 2)}\n`);
}
