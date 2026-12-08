// 诊断（不需要大模型）：世界页 → 聊天（/home）→ 回到世界，有没有误显示「已在另一个窗口游玩」（Occupied）。
// 用法：node scripts/lab/v12-tab-roles.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v12-tab-roles').init()
const browser = await launchBrowser()
const state = async page => ({
  url: new URL(page.url()).pathname,
  occupied: await page.getByTestId('occupied-notice').count().catch(() => -1),
  connection: await page.getByTestId('connection-state').first().textContent({ timeout: 500 }).catch(() => null),
})
try {
  const h = await Human.create(browser, `tr${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const page = h.page
  await page.getByTestId('connection-state').filter({ hasText: '已连接' }).waitFor({ timeout: 20000 })
  await run.log('world.first', await state(page))
  const navs = await page.locator('a[href]').evaluateAll(as => as.map(a => [a.getAttribute('href'), a.dataset.testid ?? a.textContent.trim().slice(0, 12)]))
  await run.log('world.links', { navs })
  // 整页跳转（地址栏、刷新、外部链接）：旧页面的 WebSocket 由浏览器在卸载时关闭。
  for (const [name, go] of [['goto', () => page.goto(new URL('/', page.url()).href)], ['reload', async () => { await page.goto(new URL('/', page.url()).href); await page.reload() }]]) {
    await page.goto(new URL('/home', page.url()).href)
    await sleep(800)
    await run.log(`${name}.home`, await state(page))
    await go()
    for (const ms of [300, 1500, 4000]) {
      await sleep(ms)
      await run.log(`${name}.world.${ms}`, await state(page))
    }
  }
  for (let round = 1; round <= 3; round++) {
    // 世界页里没有直达 /home 的链接时，用浏览器内导航（不整页刷新）。
    await page.evaluate(() => { history.pushState({}, '', '/home'); dispatchEvent(new PopStateEvent('popstate')) })
    await sleep(round === 1 ? 1500 : 300)
    await run.log(`home.${round}`, await state(page))
    await page.goBack()
    for (const ms of [200, 1000, 3000]) {
      await sleep(ms)
      await run.log(`world.${round}.${ms}`, await state(page))
    }
  }
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
