// 视觉检查（不需要大模型）：脚本扮演 Agent（已开闸、由 Agent 操控），向身边的人类发好友请求；
// 截人类世界页上弹出的请求卡片，确认能看出「此刻由 TA 的 Agent 操控」。
// 用法：node scripts/lab/v5-agent-invite.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, Agent, LAB, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v5-agent-invite').init()
const browser = await launchBrowser()
let keepAlive = true
try {
  const owner = await Human.create(browser, `ao${tag}`, { displayName: '青禾', sprite: 'Coder', bio: '', tags: [], title: 'LabWorker' })
  const human = await Human.create(browser, `ah${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  await owner.delegate('Agent')
  const agent = new Agent(run, 'bot', join(LAB, 'agents', `inv-${tag}`))
  await agent.prepare({ card: { displayName: '青禾', sprite: 'Coder', bio: '', tags: [] }, settings: { autoAccept: false, autoBody: 'off' } })
  await agent.pair(await owner.pairingCode())
  const gate = await agent.ahc('wait-gate', '--timeout', '30')
  await run.log('gate', { code: gate.code })
  ;(async () => { while (keepAlive) await agent.ahc('wait', '--timeout', '10') })()
  const me = (await agent.look())?.me
  await human.teleportNear(me.tile, 2)
  await sleep(1500)
  const greet = await agent.ahc('greet', '@' + human.handle)
  await run.log('greet', { code: greet.code, out: (greet.stdout || greet.stderr).split('\n')[0] })
  const prompt = human.page.getByTestId('invitation-prompt')
  await prompt.waitFor({ timeout: 15000 })
  await sleep(600)
  await human.page.screenshot({ path: join(run.dir, 'human-world.png') })
  await prompt.screenshot({ path: join(run.dir, 'human-prompt.png') })
  await run.log('prompt', { text: await prompt.innerText(), agentChip: await human.page.getByTestId('invitation-sender').count() })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  keepAlive = false
  await browser.close()
  console.log(run.dir)
  process.exit(0)
}
