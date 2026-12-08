// 视觉检查（不需要大模型）：主人托管给 Agent 后待在「我的社交」主页；脚本扮演的 Agent 替主人给好友发一句私聊。
// 导航底部的托管卡片应出现「刚刚替你对 TA 说」和那句话；点它打开那个私聊（r24）。
// 用法：node scripts/lab/v9-agent-latest.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, Agent, sleep, LAB } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v9-agent-latest').init()
const browser = await launchBrowser()
let keepAlive = true
try {
  const card = { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }
  const owner = await Human.create(browser, `own${tag}`, card)
  const friend = await Human.create(browser, `fr${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  const me = (await owner.api('GET', '/api/v1/world/status').catch(() => null))?.avatar?.tile ?? { x: 61, y: 34 }
  await friend.teleportNear(me, 2)
  await sleep(1200)
  await owner.acquaint(friend.id); await sleep(500)
  await friend.respond(owner.id, { kind: 'Acquaint' }, true)
  await owner.open('home')
  await owner.page.setViewportSize({ width: 1280, height: 800 })
  await owner.page.getByTestId('home-page').waitFor({ timeout: 15000 })
  await owner.delegate('Agent')
  const agent = new Agent(run, 'bot', join(LAB, 'agents', `bot-${tag}`))
  await agent.prepare({ card, settings: {} })
  await agent.pair(await owner.pairingCode())
  await run.log('gate', { code: (await agent.ahc('wait-gate', '--timeout', '30')).code })
  ;(async () => { while (keepAlive) await agent.ahc('wait', '--timeout', '10') })()
  const said = await agent.ahc('say', '@' + friend.handle, '周末要不要一起去湖边画速写？我带了两块画板。')
  await run.log('say', { code: said.code })
  const latest = owner.page.getByTestId('hub-agent-latest')
  await latest.waitFor({ timeout: 15000 })
  await run.log('latest', { text: await latest.textContent() })
  await owner.page.screenshot({ path: join(run.dir, 'home-agent-latest.png') })
  await latest.click()
  await sleep(1500)
  await run.log('opened', { thread: await owner.page.getByTestId('chat-back').count() })
  await owner.page.screenshot({ path: join(run.dir, 'home-agent-latest-opened.png') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  keepAlive = false
  await browser.close()
  console.log(run.dir)
}
