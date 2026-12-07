// 视觉检查（不需要大模型）：手机竖屏（390×844）上的世界页——好友请求卡片、头顶气泡、聊天面板。
// 用法：node scripts/lab/v6-mobile.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v6-mobile').init()
const browser = await launchBrowser()
try {
  const a = await Human.create(browser, `ma${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [], title: 'NightOwl' })
  const b = await Human.create(browser, `mb${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  await b.page.setViewportSize({ width: 390, height: 844 })
  const me = (await b.api('GET', '/api/v1/world/status').catch(() => null))?.avatar?.tile ?? { x: 61, y: 34 }
  await a.teleportNear(me, 2)
  await sleep(1200)
  await a.acquaint(b.id)
  await b.page.getByTestId('invitation-prompt').waitFor({ timeout: 15000 })
  await sleep(500)
  await b.page.screenshot({ path: join(run.dir, '1-prompt.png') })
  await b.page.getByTestId('invitation-accept').click()
  await sleep(1000)
  const conv = await a.directWith(b.id)
  await a.send(conv, '嗨！晚上一起去操场跑两圈吗？')
  await sleep(800)
  await b.page.screenshot({ path: join(run.dir, '2-bubble.png') })
  await b.page.getByTestId('chat-toggle').click().catch(() => {})
  await sleep(800)
  await b.page.screenshot({ path: join(run.dir, '3-chat.png') })
  await run.log('shots', { conv: !!conv })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
