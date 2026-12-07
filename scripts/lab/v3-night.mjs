// 视觉检查（不需要大模型）：三个人站在一起，分别在清晨 / 正午 / 傍晚 / 入夜 / 深夜截世界页。
// 用法：node scripts/lab/v3-night.mjs   （需要 LAN 服务在 AHC_BASE，默认 8765）
import { Run, launchBrowser, Human, sleep, BASE } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v3-night').init()
const browser = await launchBrowser()
try {
  const a = await Human.create(browser, `na${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  const b = await Human.create(browser, `nb${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const c = await Human.create(browser, `nc${tag}`, { displayName: '阿澈', sprite: 'Runner', bio: '', tags: [] })
  const me = (await a.api('GET', '/api/v1/world/status').catch(() => null))?.avatar?.tile ?? { x: 61, y: 34 }
  await b.teleportNear(me, 2)
  await c.teleportNear(me, 3)
  for (const hour of [6, 12, 18, 19.8, 23]) {
    await a.page.goto(`${BASE}/?hour=${hour}`, { waitUntil: 'domcontentloaded' })
    await sleep(2500)
    await a.page.screenshot({ path: join(run.dir, `h${String(hour).replace('.', '_')}.png`) })
    const label = await a.page.getByTestId('sky-label').textContent().catch(() => null)
    await run.log('shot', { hour, label })
  }
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
