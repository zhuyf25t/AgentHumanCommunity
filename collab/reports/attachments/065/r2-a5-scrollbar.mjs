// Diagnostic control using Chromium's native-scrollbar flag. The candidate is unmodified.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [origin, output] = process.argv.slice(2);
assert(origin && output, 'Provide the LAN origin and output JSON path');
const { chromium, expect: defaultExpect } = createRequire(resolve('frontend/package.json'))('@playwright/test');
const expect = defaultExpect.configure({ timeout: 12000 });
const layouts = [
  { viewport: { width: 1440, height: 900 }, cases: [
    { id: 'r1-upper-left', x: 256, y: 95, steps: 2 },
    { id: 'interior', x: 851, y: 358, steps: 2 },
    { id: 'lower-right', x: 1184, y: 777, steps: 2 },
  ] },
  { viewport: { width: 1366, height: 768 }, cases: [
    { id: 'r1-interior', x: 791, y: 306, steps: 3 },
  ] },
];
const rounded = value => Math.round(value * 100) / 100;
const report = { origin, startedUtc: new Date().toISOString(), modes: {} };

async function instrument(page) {
  await page.getByTestId('big-map-viewport').evaluate(viewport => {
    const surface = viewport.querySelector('[data-testid="big-map-surface"]');
    const canvas = surface.querySelector('canvas');
    const header = viewport.closest('section').querySelector('header > span');
    const samples = [];
    let sequence = 0;
    let previous = '';
    let raf;
    const rect = element => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const snapshot = label => {
      const measured = {
        header: header.textContent.trim().replaceAll(/\s+/g, ' '),
        client: { width: viewport.clientWidth, height: viewport.clientHeight },
        offset: { width: viewport.offsetWidth, height: viewport.offsetHeight },
        gutter: { vertical: viewport.offsetWidth - viewport.clientWidth, horizontal: viewport.offsetHeight - viewport.clientHeight },
        viewport: rect(viewport), surface: rect(surface), wrapper: rect(surface.parentElement),
        inlineSurfaceWidth: surface.style.width,
        scroll: { x: viewport.scrollLeft, y: viewport.scrollTop },
        max: { x: viewport.scrollWidth - viewport.clientWidth, y: viewport.scrollHeight - viewport.clientHeight },
        map: { width: canvas.width, height: canvas.height },
      };
      const signature = JSON.stringify(measured);
      if (label === 'raf' && signature === previous) return;
      previous = signature;
      const entry = { label, sequence: ++sequence, timeMs: performance.now(), ...measured };
      samples.push(entry);
      return entry;
    };
    const observer = new ResizeObserver(() => snapshot('ResizeObserver'));
    observer.observe(viewport);
    const mutation = new MutationObserver(() => snapshot('MutationObserver'));
    mutation.observe(surface, { attributes: true, attributeFilter: ['style'] });
    mutation.observe(surface.parentElement, { attributes: true, attributeFilter: ['style'] });
    mutation.observe(header, { subtree: true, childList: true, characterData: true });
    const onScroll = () => snapshot('scroll');
    const onWheel = () => snapshot('wheel-capture');
    viewport.addEventListener('scroll', onScroll);
    viewport.addEventListener('wheel', onWheel, { capture: true, passive: true });
    function draw() {
      snapshot('raf');
      raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
    window.r2A5Trace = {
      snapshot,
      stop() {
        cancelAnimationFrame(raf);
        observer.disconnect();
        mutation.disconnect();
        viewport.removeEventListener('scroll', onScroll);
        viewport.removeEventListener('wheel', onWheel, true);
        return samples;
      },
    };
    snapshot('initial');
  });
}

function summarize(before, after, cursor) {
  return Object.fromEntries([['x', 'width'], ['y', 'height']].map(([axis, dim]) => {
    const beforeFraction = (cursor[axis] - before.surface[axis]) / before.surface[dim];
    const afterFraction = (cursor[axis] - after.surface[axis]) / after.surface[dim];
    const ideal = beforeFraction * after.surface[dim] + after.surface[axis] + after.scroll[axis] - cursor[axis];
    const best = Math.max(0, Math.min(after.max[axis], ideal));
    return [axis, {
      oldTile: Math.floor(beforeFraction * before.map[dim]), newTile: Math.floor(afterFraction * after.map[dim]),
      clientBefore: before.client[dim], clientAfter: after.client[dim], ideal: rounded(ideal), best: rounded(best),
      actual: after.scroll[axis], max: after.max[axis], residual: rounded(after.scroll[axis] - best),
    }];
  }));
}

async function checkLayout(browser, viewport, cases) {
  const context = await browser.newContext({ baseURL: origin, viewport });
  try {
    const page = await context.newPage();
    await page.goto('/');
    const map = page.getByRole('dialog', { name: '大地图' });
    const result = {};
    for (const cursor of cases) {
      await page.getByTestId('action-bar').getByRole('button', { name: /^穿越/ }).click();
      await expect(page.getByTestId('big-map-canvas')).toBeVisible();
      await expect(map.locator('header > span')).toContainText('缩放 1.00×');
      await instrument(page);
      const steps = [];
      for (let index = 1; index <= cursor.steps; index++) {
        await page.mouse.move(cursor.x, cursor.y);
        const before = await page.evaluate(i => window.r2A5Trace.snapshot(`step-${i}-before`), index);
        await page.mouse.wheel(0, -120);
        await expect(map.locator('header > span')).toContainText(`缩放 ${(1.25 ** index).toFixed(2)}×`);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
        const after = await page.evaluate(i => window.r2A5Trace.snapshot(`step-${i}-after`), index);
        steps.push({ index, before, after, compared: summarize(before, after, cursor) });
      }
      result[cursor.id] = { cursor, steps, timeline: await page.evaluate(() => window.r2A5Trace.stop()) };
      await map.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(map).toBeHidden();
    }
    return result;
  } finally {
    await context.close();
  }
}

for (const mode of ['native', 'hidden-control']) {
  const browser = await chromium.launch({
    executablePath: process.env.AHC_A5_CHROMIUM, headless: true,
    ignoreDefaultArgs: mode === 'native' ? ['--hide-scrollbars'] : [], args: ['--enable-unsafe-swiftshader'],
  });
  const result = report.modes[mode] = { chromium: browser.version(), sizes: {} };
  try {
    for (const { viewport, cases } of layouts) {
      const size = `${viewport.width}x${viewport.height}`;
      try {
        result.sizes[size] = await checkLayout(browser, viewport, cases);
        const last = Object.fromEntries(Object.entries(result.sizes[size]).map(([id, entry]) => [id, entry.steps.at(-1).compared]));
        console.log(mode, size, JSON.stringify(last));
      } catch (error) {
        result.sizes[size] = { error: String(error.stack ?? error) };
        console.error(mode, size, result.sizes[size].error);
        process.exitCode = 2;
      }
    }
  } finally {
    await browser.close();
  }
}
report.endedUtc = new Date().toISOString();
await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
