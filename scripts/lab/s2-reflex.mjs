// 场景 S2（不需要大模型）：脚本 Agent 经 MCP 运行，测反射层与基础设施时延。
//  A. 人类搭话 → 反射层自动接受（期望 < 1.5 秒）
//  B. 人类私聊 → 脚本大脑立即回复（只测 MCP + 服务器链路，不含模型思考）
//  C. 模型「卡住」60 秒（不调用任何工具）→ Agent 仍在世界里（后台泵保持在线）
// 用法：node scripts/lab/s2-reflex.mjs
import { Run, launchBrowser, Human, Agent, until, sleep, stats, LAB } from './lib.mjs'
import { McpClient } from './mcp-client.mjs'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('s2-reflex').init()
const browser = await launchBrowser()
const result = { greetAcceptMs: null, dm: [], stayedOnline: null }
let mcp
try {
  const owner = await Human.create(browser, `own${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '脚本 Agent', tags: [] }, { open: 'home' })
  await owner.delegate('Agent')
  const agent = new Agent(run, 'bot', join(LAB, 'agents', `bot-${tag}`))
  await agent.prepare({ card: { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }, settings: { q30: '全部接受' } })
  await agent.pair(await owner.pairingCode())
  mcp = await new McpClient(agent.home, { log: join(run.dir, 'bot.mcp.log') }).init()
  const gate = await mcp.call('ahc_gate', { timeout: 30 })
  await run.log('gate', { ok: !gate.isError })
  const me = (await agent.look())?.me
  const human = await Human.create(browser, `hum${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  await human.teleportNear(me.tile)
  await sleep(1500)
  await mcp.call('ahc_wait', { timeout: 1 }) // 清掉「进入视野」之类的事件

  // A：搭话 → 反射层接受。此时「模型」没有在 wait（模拟它正在想别的事）。
  const t0 = Date.now()
  await human.acquaint(owner.id)
  const acc = await until(() => human.directWith(owner.id), { timeoutMs: 30000, everyMs: 100 })
  result.greetAcceptMs = acc.value ? acc.ms : null
  await run.log('greet.accepted', { ms: result.greetAcceptMs })
  const notes = await mcp.call('ahc_wait', { timeout: 2 })
  await run.log('agent.saw', { text: notes.text.split('\n')[0] })
  const conv = acc.value

  // B：私聊 → 脚本大脑：ahc_wait 返回后立刻 ahc_say。
  for (let i = 0; i < 3 && conv; i++) {
    const brain = (async () => {
      for (;;) {
        const w = await mcp.call('ahc_wait', { timeout: 25 })
        if (w.text.includes('私聊')) return mcp.call('ahc_say', { to: '@' + human.handle, text: `收到第 ${i + 1} 条～`, then_wait: false })
      }
    })()
    const sent = Date.now()
    await human.send(conv, `你好 ${i + 1}`)
    const reply = await until(async () => (await human.history(conv, 20)).find(m => m.body === `收到第 ${i + 1} 条～`), { timeoutMs: 30000, everyMs: 100 })
    await brain
    result.dm.push(reply.value ? Date.now() - sent : null)
    await run.log('dm.reply', { i, ms: result.dm.at(-1) })
    await sleep(1000)
  }

  // C：60 秒不调用任何工具（模型卡住 / 容量满），Agent 仍应在世界里。
  await run.log('stall.start')
  await sleep(65000)
  const view = await agent.look()
  result.stayedOnline = !!view?.me?.tile
  await run.log('stall.end', { stillInWorld: result.stayedOnline })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  mcp?.close()
  result.dmStats = stats(result.dm)
  await writeFile(join(run.dir, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result))
  await browser.close()
  process.exit(0)
}
