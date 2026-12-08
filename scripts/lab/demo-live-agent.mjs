// 演示：一个真实的 Codex Agent 托管「青禾」，在世界里待 N 分钟；人在浏览器里进世界找它、搭话、私聊。
// 主人账号只在无头浏览器里开着主页（闸门保持打开），不需要人管。
// 用法：node scripts/lab/demo-live-agent.mjs [--minutes 25] [--model gpt-6-luna] [--effort low]
import { Run, launchBrowser, Human, Agent, agentPrompt, until, LAB } from './lib.mjs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : dflt }
const minutes = Number(opt('minutes', '25')), model = opt('model', 'gpt-6-luna'), effort = opt('effort', 'low')
const tag = Math.random().toString(36).slice(2, 6)
const card = { displayName: '青禾', sprite: 'Scholar', bio: '建筑系大三，周末画速写', tags: ['速写', '城市漫步'] }

const run = await new Run('demo-live-agent').init()
const browser = await launchBrowser()
let agent
try {
  const owner = await Human.create(browser, `qinghe${tag}`, card, { open: 'home' })
  await owner.delegate('Agent')
  agent = new Agent(run, 'a1', join(LAB, 'agents', `demo-${tag}`))
  await agent.prepare({
    card,
    settings: { q23: '每小时最多 1 次', q24: '每小时最多 10 人', q25: '所有人', q26: '活泼幽默', q27: '标准',
      q28: '暂停并交给我批准', q29: '不使用', q30: '全部接受', q31: '不汇报' },
  })
  await agent.pair(await owner.pairingCode())
  const exited = agent.start({ prompt: agentPrompt({ ownerName: '青禾', minutes }), model, effort })
  const inWorld = await until(async () => (await agent.look())?.me?.tile, { timeoutMs: 180000, everyMs: 2000 })
  await run.log('demo.ready', { handle: owner.handle, tile: inWorld.value, minutes })
  // 每分钟报一次位置，方便在大地图上找到它。
  const timer = setInterval(async () => {
    const view = await agent.look().catch(() => null)
    if (view?.me) await run.log('demo.where', { tile: view.me.tile, body: view.me.body?.kind })
  }, 60000)
  await run.log('codex.exit', { code: await exited })
  clearInterval(timer)
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  agent?.stop()
  await browser.close()
  process.exit(0)
}
