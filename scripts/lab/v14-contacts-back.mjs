// 视觉检查（不需要大模型）：从通讯录点开会话，返回仍是通讯录（主人反馈 2026-12-08）。
// 三种界面：主页宽屏（左通讯录右会话）、主页手机宽度（整栏切换）、世界右侧聊天面板。
// 用法：node scripts/lab/v14-contacts-back.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v14-contacts-back').init()
const browser = await launchBrowser()
const spa = (page, path) => page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
const seen = async (page) => ({
  contacts: await page.getByTestId('chat-contacts-view').isVisible(),
  thread: await page.getByTestId('chat-input').isVisible(),
  back: await page.getByTestId('chat-back').isVisible(),
  current: await page.locator('[data-testid="friend-row"][aria-current="true"]').count(),
  // 世界里的聊天面板没有带 aria-current 的导航：先数一下，免得 textContent 空等 30 秒。
  nav: await page.locator('[aria-current="page"]').count() ? await page.locator('[aria-current="page"]').first().textContent() : null,
})
try {
  const a = await Human.create(browser, `ca${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const b = await Human.create(browser, `cb${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '图书馆三楼常驻', tags: ['速写'] })
  const [, x, y] = /^\((\d+), (\d+)\)$/.exec(await a.page.getByTestId('minimap-coords').textContent())
  await b.teleportNear({ x: Number(x), y: Number(y) }, 2)
  await sleep(1000)
  await a.acquaint(b.id); await sleep(500)
  await b.respond(a.id, { kind: 'Acquaint' }, true)
  await sleep(1000)
  const page = a.page
  const friend = page.getByTestId('friend-row').first().getByTestId('friend-open')

  // ① 世界里的聊天面板（900 宽）
  await page.getByTestId('chat-toggle').click()
  await page.getByTestId('chat-contacts').click()
  await friend.click()
  await sleep(600)
  await run.log('dock.open', await seen(page))
  await page.screenshot({ path: join(run.dir, 'dock-open.png') })
  await page.getByTestId('chat-back').click()
  await sleep(300)
  await run.log('dock.back', await seen(page))

  // 点头像看名片（名片入口，主人反馈 2026-12-08）
  await page.getByTestId('friend-row').first().getByTestId('friend-card').click()
  const dialog = page.getByTestId('card-dialog')
  await dialog.waitFor({ timeout: 5000 })
  await run.log('card', { text: (await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 200),
    chat: await dialog.getByTestId('card-dialog-chat').isVisible() })
  await page.screenshot({ path: join(run.dir, 'card-dialog.png') })
  await dialog.getByTestId('card-dialog-close').click()

  // ② 主页宽屏：左边通讯录，右边会话，导航停在「通讯录」
  await page.setViewportSize({ width: 1280, height: 800 })
  await spa(page, '/home')
  await page.getByTestId('home-nav-contacts').click()
  await friend.click()
  await sleep(800)
  await run.log('home.wide', await seen(page))
  await page.screenshot({ path: join(run.dir, 'home-wide.png') })

  // ③ 主页手机宽度：整栏切到会话，返回回到通讯录
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('home-nav-contacts').click()
  await friend.click()
  await sleep(800)
  await run.log('home.phone.open', await seen(page))
  await page.screenshot({ path: join(run.dir, 'home-phone-open.png') })
  await page.getByTestId('chat-back').click()
  await sleep(300)
  await run.log('home.phone.back', await seen(page))
  await page.screenshot({ path: join(run.dir, 'home-phone-back.png') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
