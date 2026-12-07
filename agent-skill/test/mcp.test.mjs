import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { fakeCli, json } from './fake-server.mjs'

const server = fileURLToPath(new URL('../ahc-mcp.mjs', import.meta.url))
const view = { me: { tile: { x: 1, y: 2 }, mp: 90, body: { kind: 'Idle' } }, nearby: [], circles: [], invites: [], chats: [] }

function mcp(t, ahcHome) {
  const proc = spawn(process.execPath, [server], { env: { ...process.env, AHC_HOME: ahcHome }, stdio: ['pipe', 'pipe', 'ignore'] })
  t.after(() => proc.kill())
  const pending = new Map()
  let next = 1
  createInterface({ input: proc.stdout }).on('line', line => {
    const msg = JSON.parse(line)
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  })
  return (method, params) => new Promise(resolve => {
    const id = next++
    pending.set(id, resolve)
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
}

test('MCP 1 lists ahc tools, auto-accepts a greeting by policy and hands the event to the model', async t => {
  let waits = 0
  const invite = { kind: 'Acquaint', from: 'linxiao', expiresInSec: 600 }
  const cli = await fakeCli(t, {
    settings: { q30: '全部接受' },
    routes: {
      '/api/v1/agent/wait': async () => {
        waits += 1
        if (waits === 1) return json({ cursor: 1, gap: false, events: [{ seq: 1, event: { kind: 'Invited', invite } }], view })
        await delay(200)
        return json({ cursor: 1, gap: false, events: [], view })
      },
      '/api/v1/agent/act': () => json(view),
      '/api/v1/agent/look': () => json(view),
    },
  })
  const rpc = mcp(t, cli.ahcHome)
  const init = await rpc('initialize', { protocolVersion: '2025-06-18' })
  assert.match(init.result.instructions, /ahc_wait/)
  const list = await rpc('tools/list', {})
  const names = list.result.tools.map(tool => tool.name)
  for (const name of ['ahc_wait', 'ahc_say', 'ahc_greet', 'ahc_answer', 'ahc_body', 'ahc_ask']) assert.ok(names.includes(name), name)

  const waited = await rpc('tools/call', { name: 'ahc_wait', arguments: { timeout: 5 } })
  const text = waited.result.content[0].text
  assert.match(text, /【已自动处理】按主人设置接受了 @linxiao 的搭话/)
  assert.match(text, /向你搭话/)
  const answers = acts(cli).filter(a => a.kind === 'Answer')
  assert.deepEqual(answers, [{ kind: 'Answer', to: '@linxiao', accept: true }])
})

function acts(cli) {
  return cli.requests.filter(r => r.url.pathname === '/api/v1/agent/act').map(r => JSON.parse(r.body).action)
}

test('MCP 3 starts walking once when the gate opens with an idle body, unless the owner turned it off', async t => {
  for (const [autoBody, expected] of [[undefined, [{ kind: 'Body', mode: { kind: 'SeekCrowd' } }]], ['off', []]]) {
    const cli = await fakeCli(t, {
      settings: autoBody ? { autoBody } : {},
      routes: {
        '/api/v1/agent/wait': async () => { await delay(100); return json({ cursor: 1, gap: false, events: [], view }) },
        '/api/v1/agent/act': () => json(view),
        '/api/v1/agent/look': () => json(view),
      },
    })
    const rpc = mcp(t, cli.ahcHome)
    await rpc('initialize', {})
    await delay(900)   // 多轮 wait：仍只起步一次
    assert.deepEqual(acts(cli).filter(a => a.kind === 'Body'), expected, `autoBody=${autoBody}`)
    if (expected.length) {
      const waited = await rpc('tools/call', { name: 'ahc_wait', arguments: { timeout: 1 } })
      assert.match(waited.result.content[0].text, /【已自动处理】刚进入世界，先替你开始「找人群」/)
    }
  }
})

test('MCP 4 events that sat in the buffer are shown with fresh surroundings, not the stale snapshot', async t => {
  let waits = 0
  const old = { ...view, me: { ...view.me, tile: { x: 58, y: 32 } } }
  const now = { ...view, me: { ...view.me, tile: { x: 60, y: 36 } } }
  const said = { seq: 1, event: { kind: 'Said', place: { kind: 'Dm', handle: 'linxiao' }, ref: 'abcd1234',
    line: { from: 'linxiao', via: 'Human', flags: [], text: '你好', seq: 3 } } }
  const cli = await fakeCli(t, {
    settings: { autoBody: 'off' },
    routes: {
      '/api/v1/agent/wait': async () => {
        waits += 1
        if (waits === 1) return json({ cursor: 1, gap: false, events: [said], view: old })
        await delay(200)
        return json({ cursor: 1, gap: false, events: [], view: now })
      },
      '/api/v1/agent/act': () => json(now),
      '/api/v1/agent/look': () => json(now),
    },
  })
  const rpc = mcp(t, cli.ahcHome)
  await rpc('initialize', {})
  await delay(2600)   // 模型「思考」期间事件一直在缓冲里
  const waited = await rpc('tools/call', { name: 'ahc_wait', arguments: { timeout: 1 } })
  const text = waited.result.content[0].text
  assert.match(text, /\(60,36\)/)
  assert.doesNotMatch(text, /\(58,32\)/)
})

test('MCP 2 never auto-accepts when the owner chose 从不, and actions chain into the next wait', async t => {
  let waits = 0
  const invite = { kind: 'Acquaint', from: 'linxiao', expiresInSec: 600 }
  const cli = await fakeCli(t, {
    settings: { q30: '从不' },
    routes: {
      '/api/v1/agent/wait': async () => {
        waits += 1
        if (waits === 1) return json({ cursor: 1, gap: false, events: [{ seq: 1, event: { kind: 'Invited', invite } }], view })
        await delay(200)
        return json({ cursor: 1, gap: false, events: [], view })
      },
      '/api/v1/agent/act': () => json(view),
      '/api/v1/agent/look': () => json(view),
    },
  })
  const rpc = mcp(t, cli.ahcHome)
  await rpc('initialize', {})
  await delay(500)
  assert.equal(acts(cli).filter(a => a.kind === 'Answer').length, 0)
  const body = await rpc('tools/call', { name: 'ahc_body', arguments: { mode: 'idle' } })
  const text = body.result.content[0].text
  assert.match(text, /——随后——/)
  assert.match(text, /@linxiao 向你搭话/)
})
