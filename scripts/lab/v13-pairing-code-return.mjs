// 视觉检查（不需要大模型）：生成配对码后站内切到世界页再回来，码仍在、倒计时接着走；刷新后码隐藏（浏览器不保存）。
// 用法：node scripts/lab/v13-pairing-code-return.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v13-pairing-code-return').init()
const browser = await launchBrowser()
const spa = (page, path) => page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
const visible = page => page.getByTestId('agent-code').isVisible()
try {
  const h = await Human.create(browser, `pc${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }, { open: 'home' })
  const page = h.page
  await spa(page, '/me/agent')
  await page.getByTestId('agent-generate').click()
  await page.getByTestId('agent-code').waitFor({ timeout: 10000 })
  const before = await page.getByTestId('agent-countdown').innerText()
  await spa(page, '/')
  await page.waitForSelector('canvas', { timeout: 30000 })
  await sleep(3000)
  await page.goBack()
  await page.getByTestId('agent-status').waitFor({ timeout: 10000 })
  await sleep(500)
  const after = await page.getByTestId('agent-countdown').innerText().catch(() => null)
  await run.log('back', { visible: await visible(page), before, after })
  await page.screenshot({ path: join(run.dir, 'back.png') })
  await page.reload()
  await page.getByTestId('agent-status').waitFor({ timeout: 10000 })
  await sleep(500)
  await run.log('reload', { visible: await visible(page) })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
