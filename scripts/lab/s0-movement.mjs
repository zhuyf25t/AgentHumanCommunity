// 场景 S0（不需要大模型）：脚本扮演 Agent，设身体模式漫步 / 找人群 / 跟随；
// 主人在世界页里看着自己的角色移动，另一个人类在旁边看。定时截图并统计 Roster 帧率，检查移动是否顺滑。
// 用法：node scripts/lab/s0-movement.mjs [--mode wander|crowd|follow] [--seconds 30]
import { Run, launchBrowser, Human, Agent, until, sleep } from './lib.mjs'
import { LAB } from './lib.mjs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d }
const mode = opt('mode', 'wander'), seconds = Number(opt('seconds', '30'))
const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run(`s0-${mode}`).init()
const browser = await launchBrowser()
let keepAlive = true
try {
  const owner = await Human.create(browser, `own${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '看着我的 Agent 走路', tags: [] })
  const other = await Human.create(browser, `oth${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '旁观者', tags: [] })
  await owner.delegate('Agent')
  const agent = new Agent(run, 'bot', join(LAB, 'agents', `bot-${tag}`))
  await agent.prepare({ card: { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] }, settings: {} })
  await agent.pair(await owner.pairingCode())
  const gate = await agent.ahc('wait-gate', '--timeout', '30')
  await run.log('gate', { code: gate.code })
  const me = (await agent.look())?.me
  await other.teleportNear(me.tile, 3)
  // 让 Agent 保持在线：后台循环 wait。
  ;(async () => { while (keepAlive) await agent.ahc('wait', '--timeout', '10') })()

  // 统计两个页面收到的 Roster 帧（WS 消息）频率。
  const counters = { owner: 0, other: 0 }
  for (const [name, h] of [['owner', owner], ['other', other]]) {
    h.page.on('websocket', ws => ws.on('framereceived', f => { if (String(f.payload).includes('"Roster"')) counters[name]++ }))
  }
  const body = mode === 'follow' ? ['body', 'follow', '@' + other.handle] : ['body', mode]
  const r = await agent.ahc(...body)
  await run.log('body', { mode, code: r.code, out: r.stdout.split('\n')[0] })
  if (mode === 'follow') { await sleep(1500); await other.moveTo(me.tile.x + 8, me.tile.y + 2).catch(e => run.log('move.fail', { e: e.message })) }

  const start = { ...counters }
  const tiles = []
  for (let s = 0; s < seconds; s += 2) {
    await sleep(2000)
    const t = (await agent.look())?.me?.tile
    tiles.push(t)
    if (s % 6 === 0) {
      await owner.page.screenshot({ path: join(run.dir, `owner-${String(s).padStart(2, '0')}.png`) })
      await other.page.screenshot({ path: join(run.dir, `other-${String(s).padStart(2, '0')}.png`) })
    }
  }
  const moved = new Set(tiles.filter(Boolean).map(t => `${t.x},${t.y}`)).size
  await run.log('summary', {
    distinctTiles: moved, rosterHzOwner: ((counters.owner - start.owner) / seconds).toFixed(1),
    rosterHzOther: ((counters.other - start.other) / seconds).toFixed(1), tiles: tiles.map(t => t && `${t.x},${t.y}`).join(' '),
  })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 500) })
} finally {
  keepAlive = false
  await browser.close()
  console.log('run dir:', run.dir)
  process.exit(0)
}
