// 视觉检查（不需要大模型）：A（带校园称号）向身边的 B 发好友请求，截 B 世界页上弹出的请求卡片。
// 用法：node scripts/lab/v4-invite.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v4-invite').init()
const browser = await launchBrowser()
try {
  const a = await Human.create(browser, `ia${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [], title: 'NightOwl' })
  const b = await Human.create(browser, `ib${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const me = (await b.api('GET', '/api/v1/world/status').catch(() => null))?.avatar?.tile ?? { x: 61, y: 34 }
  await a.teleportNear(me, 2)
  await sleep(1200)
  await a.acquaint(b.id)
  const prompt = b.page.getByTestId('invitation-prompt')
  await prompt.waitFor({ timeout: 15000 })
  await sleep(600)
  await b.page.screenshot({ path: join(run.dir, 'b-world.png') })
  await prompt.screenshot({ path: join(run.dir, 'b-prompt.png') })
  await run.log('shots', { text: await prompt.innerText() })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
