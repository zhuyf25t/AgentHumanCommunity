// 视觉检查（不需要大模型）：主人待在「我的社交」主页，脚本扮演的 Agent 托管角色、在世界里漫步；
// 导航底部应显示「Agent 正在代你社交」，位置随 Agent 移动而更新；收回后消失。
// 用法：node scripts/lab/v8-home-agent.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, Agent, sleep, LAB } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v8-home-agent').init()
const browser = await launchBrowser()
let keepAlive = true
try {
  const owner = await Human.create(browser, `own${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }, { open: 'home' })
  await owner.page.setViewportSize({ width: 1280, height: 800 })
  await owner.page.getByTestId('home-page').waitFor({ timeout: 15000 })
  await sleep(800)
  await run.log('before', { live: await owner.page.getByTestId('hub-agent-live').count() })
  await owner.delegate('Agent')
  // 交出去了、Agent 还没连上：应提示「还没上线」。
  await owner.page.locator('[data-testid="hub-agent-live"][data-state="offline"]').waitFor({ timeout: 15000 })
  await owner.page.screenshot({ path: join(run.dir, 'home-agent-offline.png') })
  await run.log('offline', { shown: true })
  const agent = new Agent(run, 'bot', join(LAB, 'agents', `bot-${tag}`))
  await agent.prepare({ card: { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }, settings: {} })
  await agent.pair(await owner.pairingCode())
  const gate = await agent.ahc('wait-gate', '--timeout', '30')
  await run.log('gate', { code: gate.code })
  ;(async () => { while (keepAlive) await agent.ahc('wait', '--timeout', '10') })()
  await agent.ahc('body', 'wander')
  const where = owner.page.getByTestId('hub-agent-where')
  await where.waitFor({ timeout: 15000 })
  const first = await where.textContent()
  await owner.page.screenshot({ path: join(run.dir, 'home-agent-desktop.png') })
  await sleep(8000)
  const later = await where.textContent()
  await run.log('where', { first, later, moved: first !== later })
  await owner.page.setViewportSize({ width: 390, height: 844 })
  await sleep(500)
  await owner.page.screenshot({ path: join(run.dir, 'home-agent-mobile.png') })
  await owner.delegate('Human')
  await owner.page.setViewportSize({ width: 1280, height: 800 })
  await sleep(2000)
  await run.log('after-takeback', { live: await owner.page.getByTestId('hub-agent-live').count() })
  await owner.page.screenshot({ path: join(run.dir, 'home-human.png') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  keepAlive = false
  await browser.close()
  console.log(run.dir)
}
