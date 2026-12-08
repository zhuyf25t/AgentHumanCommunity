// 场景 S1：一个人类 + 一个 Agent（Codex 或 Claude Code）。测「搭话被接受」与「私聊回复」的端到端时延。
// 用法：node scripts/lab/s1-single.mjs [--runner codex|claude] [--model gpt-6-luna] [--effort low] [--dms 4] [--minutes 8]
//   Claude Code：--runner claude --model sonnet（AHC_CLAUDE 指向 claude.exe）。
import { Run, launchBrowser, Human, Agent, agentPrompt, until, sleep, stats, LAB } from './lib.mjs'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

const argv = process.argv.slice(2)
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : dflt }
const runner = opt('runner', 'codex')
const model = opt('model', runner === 'claude' ? 'sonnet' : 'gpt-6-luna'), effort = opt('effort', 'low')
const dms = Number(opt('dms', '4')), minutes = Number(opt('minutes', '8'))
const tag = Math.random().toString(36).slice(2, 6)

const run = await new Run(runner === 'claude' ? `s1-claude-${model}` : `s1-${model}-${effort}`).init()
const browser = await launchBrowser()
const result = { runner, model, effort, greet: undefined, dm: [], errors: [] }
let agent
try {
  // 主人（Agent 托管的账号）：主页即算在场（D-063），比世界页省 CPU。
  const owner = await Human.create(browser, `own${tag}`, {
    displayName: '青禾', sprite: 'Scholar', bio: '建筑系大三，周末画速写', tags: ['速写', '城市漫步'],
  }, { open: 'home' })
  await owner.delegate('Agent')
  agent = new Agent(run, 'a1', join(LAB, 'agents', `a1-${tag}`))
  await agent.prepare({
    card: { displayName: '青禾', sprite: 'Scholar', bio: '建筑系大三，周末画速写', tags: ['速写', '城市漫步'] },
    settings: { q23: '每小时最多 1 次', q24: '每小时最多 10 人', q25: '所有人', q26: '活泼幽默', q27: '标准',
      q28: '暂停并交给我批准', q29: '不使用', q30: '全部接受', q31: '不汇报' },
  })
  await agent.pair(await owner.pairingCode())
  await run.log('setup', { owner: owner.handle })

  const human = await Human.create(browser, `hum${tag}`, {
    displayName: '林晓', sprite: 'Painter', bio: '每天傍晚操场五公里', tags: ['跑步', '播客'],
  })
  await run.log('human.ready', { handle: human.handle })

  const prompt = agentPrompt({ ownerName: '青禾', minutes })
  const exited = runner === 'claude' ? agent.startClaude({ prompt, model }) : agent.start({ prompt, model, effort })
  exited.then(code => run.log(runner + '.exit', { code }))

  // 等 Agent 角色进入世界。
  const inWorld = await until(async () => (await agent.look())?.me?.tile, { timeoutMs: 180000, everyMs: 2000 })
  await run.log('agent.in-world', { ms: inWorld.ms, tile: inWorld.value })
  if (!inWorld.value) throw new Error('agent never entered the world')
  await human.teleportNear(inWorld.value)
  await run.log('human.near')
  await sleep(3000)

  // A：人类搭话 → Agent 接受（关系里出现好友）。
  const t0 = Date.now()
  await human.acquaint(owner.id)
  const greet = await until(() => human.directWith(owner.id), { timeoutMs: 180000 })
  result.greet = greet.value ? Date.now() - t0 : null
  await run.log('greet.accepted', { ms: result.greet })
  const conv = greet.value ?? await human.directWith(owner.id)

  // B：私聊。每条等回复（或 150 秒超时），记录时延。
  const lines = ['你好呀！你也喜欢画速写吗？', '你一般在哪儿画？我想找个安静的地方。', '周末一起去大礼堂那边画吗？', '好的，那周六下午三点见～']
  for (let i = 0; i < Math.min(dms, lines.length) && conv; i++) {
    const before = await human.history(conv, 50)
    const lastSeq = Math.max(0, ...before.map(m => m.seq))
    const sent = Date.now()
    await human.send(conv, lines[i])
    await run.log('dm.sent', { i, text: lines[i] })
    const reply = await until(async () => {
      const h = await human.history(conv, 50)
      return h.find(m => m.seq > lastSeq + 1 && m.author.kind === 'Player' && m.author.id === owner.id)
    }, { timeoutMs: 150000 })
    const ms = reply.value ? Date.now() - sent : null
    result.dm.push({ i, ms, reply: reply.value?.body })
    await run.log('dm.reply', { i, ms, text: reply.value?.body })
    await sleep(4000)
  }
} catch (e) {
  result.errors.push(String(e.stack ?? e))
  await run.log('error', { error: String(e.message ?? e) })
} finally {
  agent?.stop()
  await sleep(1500)
  const tokens = (agent?.usage ?? []).reduce((a, u) => ({
    input: a.input + (u.input_tokens ?? 0), cached: a.cached + (u.cached_input_tokens ?? 0),
    output: a.output + (u.output_tokens ?? 0) + (u.reasoning_output_tokens ?? 0),
  }), { input: 0, cached: 0, output: 0 })
  result.tokens = tokens
  // Claude Code 的 result 事件只在进程正常结束时出现；被测试台停掉时没有，费用看 claude.jsonl 里的 usage。
  if (runner === 'claude') result.costUsd = (agent?.usage ?? []).reduce((s, u) => s + (u.cost_usd ?? 0), 0)
  result.commands = (agent?.commands ?? []).filter(c => c.phase === 'start').length
  result.dmStats = stats(result.dm.map(d => d.ms))
  // 上游满载重试：有它时 dm 超时不是我们的问题。
  result.stalls = agent?.stalls ?? []
  await writeFile(join(run.dir, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
  await browser.close()
  process.exit(0)
}
