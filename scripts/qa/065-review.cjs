// Run against a disposable server built from the candidate. The result contains no credentials.
const { randomBytes, randomUUID } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const { chromium, expect } = createRequire(path.resolve('frontend/package.json'))('@playwright/test');

async function review(baseURL, output) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.AHC_CHROMIUM || undefined });
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const results = { browser: browser.version(), anonymous: [], observations: {} };
  try {
    for (const route of ['/me/agent', '/me/card', '/people', '/home']) {
      await page.goto(route);
      await page.getByRole('link', { name: '登录', exact: true }).waitFor();
      const privateLinks = await page.getByTestId('home-nav-requests').count();
      const pairControls = await page.getByTestId('agent-generate').count();
      results.anonymous.push({ route, title: await page.title(), privateLinks, pairControls });
    }
    const handle = '0qa065_' + randomBytes(4).toString('hex');
    const registered = await context.request.post('/api/v1/identity/register', {
      headers: { 'X-AHC-CSRF': '1' }, data: { handle, email: handle + '@example.invalid', password: randomUUID() },
    });
    expect(registered.status()).toBe(200);
    const accountId = (await registered.json()).account.id;
    await page.goto('/me/card');
    const mainNav = page.getByRole('navigation', { name: '主导航' });
    await expect(mainNav.getByText(handle, { exact: true })).toBeVisible();
    const updated = '新名片观察员';
    await page.getByTestId('card-display-name').fill(updated);
    await page.getByTestId('card-bio').fill('a'.repeat(135));
    await page.getByTestId('card-save').click();
    await page.getByTestId('card-saved').waitFor();
    results.observations.afterSave = {
      preview: await page.getByRole('complementary', { name: '名片预览' }).getByRole('heading', { level: 3 }).textContent(),
      sidebar: await mainNav.locator('.truncate').first().textContent(),
      server: (await (await context.request.get('/api/v1/profile/card/' + accountId)).json()).face.displayName,
    };
    await mainNav.getByRole('link', { name: '用户列表' }).click();
    const card = page.getByTestId('directory-card').filter({
      has: page.locator('.directory-handle', { hasText: '@' + handle }),
    });
    await expect(card.getByRole('heading')).toHaveText(updated);
    results.observations.afterSPAnavigation = await mainNav.locator('.truncate').first().textContent();
    await page.reload();
    await expect(mainNav.getByText(updated, { exact: true })).toBeVisible();
    results.observations.afterRefresh = await mainNav.locator('.truncate').first().textContent();
    await page.setViewportSize({ width: 390, height: 844 });
    results.observations.mobileDirectory = await card.evaluate(el => {
      const pane = el.closest('[data-testid="hub"]').lastElementChild;
      const bio = [...el.querySelectorAll('p')].find(p => p.textContent.length === 135);
      return { viewport: innerWidth, paneWidth: pane.clientWidth, paneScrollWidth: pane.scrollWidth,
        cardWidth: el.clientWidth, cardScrollWidth: el.scrollWidth, bioWidth: bio.clientWidth, bioScrollWidth: bio.scrollWidth };
    });
  } finally {
    writeFileSync(output, JSON.stringify(results, null, 2));
    await browser.close();
  }
}

const [baseURL, output] = process.argv.slice(2);
if (!baseURL || !output) throw new Error('Usage: node scripts/qa/065-review.cjs <baseURL> <result.json>');
review(baseURL, output).catch(error => { console.error(error); process.exitCode = 1; });
