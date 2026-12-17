import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { manifest } from '../../agent-skill/manifest.mjs'
import { readSettings, saveBinding, withLock } from '../../agent-skill/storage.mjs'
import { withFakeServer } from '../../agent-skill/test/fake-server.mjs'
import { decode, parseJson } from '../../agent-skill/validation.mjs'
import { openCheckpoint } from '../checkpoint.mjs'
import { ModelFailure } from '../decide.mjs'
import { OperationError } from '../observe.mjs'
import { delayFor, run } from '../run.mjs'
import { loadRole } from '../validate.mjs'
import { account, conversation, dm, door, epoch, guide, info, look, nextRevision,
  question, revision, rights, self, stamp, view } from './fixtures.mjs'

/** @import { AgentAction, AgentSettings, AgentView, Line } from '../../agent-skill/generated/contracts.js' */
/** @import { NpcRole } from '../NpcRole.js' */
/** @typedef {NonNullable<Parameters<typeof run>[6]>} Model */

const token = 'syntheticNpcToken'.padEnd(43, 'x')
const other = decode('AccountId', '10000000-0000-4000-8000-000000000002')
const outside = look({ me: guide, portals: [door] })
const indoor = look({ me: { ...guide, scene: 'hall', revision: nextRevision, tile: { x: 1, y: 1 } } })
const atlas = decode('AgentView', { portals: [], nearby: [], chats: [], invites: [], circles: [] })

class Game {
  /** @param {NpcRole} role @param {typeof account} id */
  constructor(role, id) {
    this.id = id
    this.face = role.face
    this.controller = new AbortController()
    /** @type {AgentView} */
    this.view = look()
    /** @type {AgentSettings | null} */
    this.rights = rights
    this.locked = false
    this.invalid = false
    this.open = true
    this.balance = 60
    this.full = false
    this.loseReceipt = false
    this.noLanding = false
    this.rejected = false
    /** @type {AgentAction[]} */
    this.actions = []
    /** @type {string[]} */
    this.requests = []
    /** @type {unknown[]} */
    this.entries = []
    /** @type {unknown[]} */
    this.portals = []
    /** @type {Line[]} */
    this.history = []
    /** @type {URLSearchParams[]} */
    this.pages = []
    /** @type {URLSearchParams[]} */
    this.waits = []
    /** @type {() => Promise<Response>} */
    this.onWait = async () => {
      this.controller.abort()
      return Response.json({ kind: 'Unauthenticated' }, { status: 401 })
    }
    /** @type {() => Promise<void>} */
    this.beforeWrite = async () => {}
    /** @type {unknown[]} */
    this.errors = []
  }

  gate() {
    const at = this.view.me
    return { presence: {
      delegation: this.locked ? 'Human' : 'Agent', agentLastSeen: stamp, worldPages: 0,
      revision: at?.revision ?? revision, ...(at ? { scene: at.scene } : {})
    }, blockers: this.locked ? ['HumanControl'] : [] }
  }

  /** @param {Request} req */
  async serve(req) {
    const { pathname, searchParams } = new URL(req.url)
    if (pathname === '/api/v1/agent/tools') {
      assert.equal(req.headers.has('Authorization'), false)
      return Response.json(manifest)
    }
    const tool = pathname === '/api/v1/profile/self-card' ? 'self.card' :
      manifest.tools.find(item => item.path === pathname && item.method === req.method)?.name
    assert.ok(tool, '未登记的请求地址')
    this.requests.push(tool)
    assert.equal(req.headers.get('Authorization'), tool === 'world.info' ? null : 'Bearer ' + token)
    assert.equal(req.headers.has('X-AHC-Pilot'), false)
    assert.equal(req.headers.has('Cookie'), false)
    if (req.method !== 'GET') {
      assert.equal(req.headers.get('X-AHC-CSRF'), '1')
      assert.equal(req.headers.has('Idempotency-Key'), false)
      await this.beforeWrite()
    }
    switch (tool) {
      case 'identity.me':
        if (this.invalid) return Response.json({ kind: 'Unauthenticated' }, { status: 401 })
        return Response.json({ via: 'Agent', account: { id: this.id, email: 'npc@example.invalid', handle: self } })
      case 'self.card': return Response.json({ accountId: this.id, handle: self, face: this.face })
      case 'agent.settings': return this.rights
        ? Response.json({ settings: this.rights, updatedAt: stamp })
        : Response.json({ kind: 'NotFound', what: 'agentSettings' }, { status: 404 })
      case 'agent.gate': return Response.json(this.gate())
      case 'world.info': return Response.json(info)
      case 'world.atlas':
        assert.equal(this.view.me, undefined)
        return Response.json({ sampledAt: stamp, revision, mp: this.balance,
          zones: [{ zoneId: 'auditorium', name: '测试区', online: this.full ? 2 : 0, capacity: 2, isOpen: this.open }] })
      case 'agent.look': return Response.json(this.view)
      case 'agent.history': {
        this.pages.push(searchParams)
        const before = Number(searchParams.get('before') ?? Infinity)
        const limit = Number(searchParams.get('limit'))
        assert.ok(limit > 0 && limit <= 20)
        assert.equal(searchParams.get('conversation'), conversation)
        return Response.json(this.history.filter(line => line.seq < before).slice(0, limit))
      }
      case 'agent.wait':
        this.waits.push(searchParams)
        return this.onWait()
      case 'agent.act': {
        const { action } = decode('ActRequest', parseJson(await req.text()))
        this.actions.push(action)
        if (this.rejected) return Response.json({ kind: 'Paused', blockers: ['HumanControl'] }, { status: 423 })
        if (action.kind === 'Say') {
          this.history.unshift(decode('Line', {
            seq: 42, from: self, via: 'Agent', flags: [], text: action.text
          }))
        }
        this.view = look()
        if (this.loseReceipt) return Response.json({})
        return Response.json(this.view)
      }
      case 'world.portal':
        this.portals.push(decode('UsePortalRequest', parseJson(await req.text())))
        if (this.noLanding) {
          return Response.json({ kind: 'Conflict', reason: 'noFreeLanding' }, { status: 409 })
        }
        this.view = indoor
        if (this.loseReceipt) return Response.json({})
        return Response.json({
          avatar: { accountId: this.id, scene: 'hall', tile: { x: 1, y: 1 }, facing: 'N',
            controller: { kind: 'Agent', hp: 99 } }, mp: 60
        })
      case 'world.enter':
        this.entries.push(decode('EnterWorldRequest', parseJson(await req.text())))
        this.view = indoor
        return Response.json(this.gate())
      default: throw new Error('出现越权请求')
    }
  }
}

/**
 * @param {'type-safety-guide' | 'lost-tour-guide'} roleId
 * @param {(game: Game, home: string, drive: (model?: Model) => Promise<void>,
 *    store: Awaited<ReturnType<typeof openCheckpoint>>) => Promise<void>} work
 */
async function fixture(roleId, work) {
  const role = await loadRole(roleId)
  const game = new Game(role, roleId === 'type-safety-guide' ? account : other)
  const parent = resolve(tmpdir())
  const home = await mkdtemp(join(parent, 'ahc-npc-test-'))
  try {
    await withFakeServer(async request => {
      try {
        return await game.serve(request)
      } catch (error) {
        game.errors.push(error)
        game.controller.abort()
        return Response.json({}, { status: 400 })
      }
    }, async server => {
      await saveBinding(home, { server, accountId: game.id, generation: 'test', autoBody: 'off' }, token)
      const store = await openCheckpoint(home, roleId, await readSettings(home))
      await work(game, home, async model => {
        game.controller = new AbortController()
        const signal = AbortSignal.any([game.controller.signal, AbortSignal.timeout(240_000)])
        await run(roleId, home, game.id, model ? 'agent' : 'program', 30, signal, model)
        assert.equal(signal.aborted && !game.controller.signal.aborted, false, '值守测试超时')
        if (game.errors.length) throw game.errors[0]
      }, store)
      if (game.errors.length) throw game.errors[0]
      const journal = await readFile(join(home, 'journal.md'), 'utf8')
      for (const secret of [token, question.text, '收窄类型', '【Agent NPC】', 'pairingCode']) {
        assert.equal(journal.includes(secret), false)
      }
    })
  } finally {
    game.controller.abort()
    if (dirname(resolve(home)) !== parent) throw new Error('测试目录路径异常')
    await rm(home, { recursive: true, force: true })
  }
}

test('同一会话的两种驱动走相同鉴权和发送流程，提交前收紧问卷则放弃决定', async () => {
  await fixture('type-safety-guide', async (game, home, drive, store) => {
    const initial = look({ chats: [dm] })
    const questionText = '现在先看属性的类型。'
    game.view = initial
    game.beforeWrite = async () => {
      const state = await store.read()
      assert.equal(state.pending?.sourceSeq, 41)
      assert.equal(state.pending?.choice.tool, 'agent.act')
    }
    await drive()
    game.view = initial
    await drive(async () => JSON.stringify({ index: 0, text: questionText }))
    const [a, b] = game.actions
    assert.ok(a?.kind === 'Say' && b?.kind === 'Say')
    assert.equal(a.to, conversation)
    assert.equal(a.to, b.to)
    assert.notEqual(a.key, b.key)
    assert.match(a.text, /^【Agent NPC】.*收窄/u)
    assert.equal(b.text, '【Agent NPC】' + questionText)
    assert.equal((await store.read()).pending, undefined)

    game.view = initial
    await drive(async () => {
      game.rights = { ...rights, replies: 'PermanentFriends' }
      return '{"index":0}'
    })
    assert.equal(game.actions.length, 2)
    game.rights = null
    await drive()
    assert.equal(game.actions.length, 2)
    await assert.rejects(run('type-safety-guide', home, other, 'program', 1, new AbortController().signal))
    game.face = (await loadRole('lost-tour-guide')).face
    await assert.rejects(drive(), /名片/u)
    assert.equal(game.actions.length, 2)
  })
})

test('未确认的回复保留原键，重启按完整会话查回本人发言，不另发一次', async () => {
  await fixture('type-safety-guide', async (game, _home, drive, store) => {
    game.view = look({ chats: [dm] })
    game.loseReceipt = true
    await store.save({ position: { epoch, after: 42 }, greetedAt: {} })
    await assert.rejects(drive(), OperationError)
    const pending = (await store.read()).pending
    const action = game.actions[0]
    assert.ok(action?.kind === 'Say' && pending?.choice.tool === 'agent.act')
    assert.deepEqual(pending.choice.action, action)
    game.loseReceipt = false
    await drive()
    assert.equal(game.actions.length, 1)
    assert.equal(game.history.length, 1)
    assert.equal(game.pages.length, 1)
    assert.equal(game.pages[0]?.has('before'), false)
    assert.equal(game.waits[0]?.get('after'), '42')
    assert.equal((await store.read()).pending, undefined)
  })
})

test('私聊补看按 before 排除上界，换代缺口重新观察，成功回执后提交整对游标', async () => {
  await fixture('type-safety-guide', async (game, _home, drive, store) => {
    const nextEpoch = decode('EventEpoch', 'e'.repeat(32))
    await store.save({ position: { epoch, after: 42 }, greetedAt: {} })
    game.history = Array.from({ length: 22 }, (_, i) => decode('Line', { ...question, seq: 40 - i }))
    game.onWait = async () => {
      if (game.waits.length === 1) {
        game.view = look({ chats: [{ ...dm, unread: 23 }] })
        return Response.json({ epoch: nextEpoch, cursor: 3, gap: true, events: [], view })
      }
      game.controller.abort()
      return Response.json({})
    }
    game.beforeWrite = async () => {
      const state = await store.read()
      assert.deepEqual(state.position, { epoch, after: 42 })
      assert.equal(state.pending?.sourceSeq, 41)
    }
    await drive()
    assert.deepEqual(game.pages.map(page => [page.get('before'), page.get('limit')]),
      [['41', '20'], ['21', '2'], ['41', '20'], ['21', '2']])
    assert.equal(game.waits[1]?.get('epoch'), nextEpoch)
    assert.equal(game.waits[1]?.get('after'), '3')
    assert.deepEqual((await store.read()).position, { epoch: nextEpoch, after: 3 })
  })
})

test('程序默认不过门，明确选门仅发送原版本和入口，失去邻接、入口或控制权均废弃', async () => {
  await fixture('lost-tour-guide', async (game, _home, drive) => {
    game.view = outside
    await drive()
    assert.equal(game.portals.length, 0)
    for (const stale of [
      look({ me: { ...guide, tile: { x: 6, y: 4 } }, portals: [door] }),
      look({ me: { ...guide, revision: nextRevision }, portals: [door] }),
      look({ me: guide }), atlas, indoor
    ]) {
      game.view = outside
      await drive(async () => {
        game.view = stale
        return '{"index":0}'
      })
    }
    game.view = outside
    await drive(async () => {
      game.locked = true
      return '{"index":0}'
    })
    game.locked = false
    assert.equal(game.portals.length, 0)
    assert.equal(game.entries.length, 0)
    await drive(async input => {
      assert.equal(input.includes(revision), false)
      assert.match(input, /"destination":"hall"/u)
      return '{"index":0}'
    })
    assert.deepEqual(game.portals, [{ expected: revision, entrance: door.entrance }])
    assert.equal(game.requests.includes('world.leave'), false)
    assert.equal(game.entries.length, 0)
  })
})

test('过门回执丢失只核对目标和新版本，无落点时不退区或另付入区费用', async () => {
  await fixture('lost-tour-guide', async (game, _home, drive, store) => {
    game.view = outside
    game.loseReceipt = true
    await assert.rejects(drive(async () => '{"index":0}'), OperationError)
    assert.equal((await store.read()).pending?.choice.tool, 'world.portal')
    game.loseReceipt = false
    await drive(async () => '{"index":0}')
    assert.equal(game.portals.length, 1)
    assert.equal((await store.read()).pending, undefined)
    game.view = outside
    game.noLanding = true
    await drive(async () => '{"index":0}')
    assert.equal(game.portals.length, 2)
    assert.equal((await store.read()).pending, undefined)
    assert.equal(game.entries.length, 0)
    assert.equal(game.requests.includes('world.leave'), false)
  })
})

test('总图只有开放、有名额、付得起且再次核实的本区可入', async () => {
  await fixture('lost-tour-guide', async (game, _home, drive) => {
    game.view = atlas
    game.full = true
    await drive()
    game.full = false
    game.open = false
    await drive()
    game.open = true
    game.balance = 19
    await drive()
    assert.equal(game.entries.length, 0)
    game.balance = 20
    await drive()
    assert.deepEqual(game.entries, [{ zoneId: 'auditorium', expected: revision }])
  })
})

test('超时、模型夹带字段、吊销、重复等待、主动停机均不写入且释放值守锁', async () => {
  await fixture('lost-tour-guide', async (game, home, drive, store) => {
    game.view = outside
    let attempts = 0
    await drive(async () => {
      attempts++
      if (attempts === 1) throw new ModelFailure()
      if (attempts === 2) return '{"index":0,"destination":"field"}'
      game.controller.abort()
      return '{"index":0}'
    })
    assert.equal(attempts, 3)
    game.invalid = true
    await assert.rejects(drive(), /失效/u)
    game.invalid = false
    game.onWait = async () => Response.json({ kind: 'Conflict', reason: 'wait already pending' }, { status: 409 })
    await assert.rejects(drive(), /已有等待/u)
    assert.equal(game.portals.length, 0)
    assert.equal((await store.read()).pending, undefined)
    await withLock(home, 'npc', () => withLock(home, 'wait', async () => {
      await assert.rejects(drive(), /已有进程/u)
    }))
  })
})

test('虚拟时钟核对闸门、限流和重试上限，重复等待立即报错', context => {
  let now = 1000
  context.mock.method(Date, 'now', () => now)
  const paused = new OperationError('agent.act', { ok: false, status: 423, exit: 10, reason: 'Paused' })
  const limited = new OperationError('agent.wait', {
    ok: false, status: 429, exit: 11, reason: 'RateLimited', retryAfterMs: 7654
  })
  const conflict = new OperationError('agent.wait', {
    ok: false, status: 409, exit: 12, reason: 'wait already pending'
  })
  const start = Date.now()
  now += delayFor(paused, 500)
  assert.equal(Date.now() - start, 30_000)
  now += delayFor(limited, 500)
  assert.equal(Date.now() - start, 37_654)
  assert.equal(delayFor(new ModelFailure(), 30_000), 30_000)
  assert.throws(() => delayFor(conflict, 500), /已有等待/u)
})

test('一个账号仍在等待时另一个账号可独立值守，重绑使迟到的决定失效', async () => {
  await fixture('type-safety-guide', async (first, firstHome, drive, store) => {
    const events = new EventEmitter()
    const started = once(events, 'waiting')
    const held = once(events, 'stop')
    first.onWait = async () => {
      events.emit('waiting')
      await held
      return Response.json({})
    }
    const running = drive()
    try {
      await Promise.race([started, running])
      assert.equal(first.waits.length, 1)
      await fixture('lost-tour-guide', async (second, secondHome, driveSecond) => {
        assert.notEqual(firstHome, secondHome)
        assert.notEqual(first.id, second.id)
        second.view = outside
        await driveSecond()
        assert.equal(second.waits.length, 1)
        assert.equal(first.controller.signal.aborted, false)
        await assert.rejects(driveSecond(async () => {
          await saveBinding(secondHome, await readSettings(secondHome), token + 'Y')
          return '{"index":0}'
        }), /绑定代次/u)
        assert.equal(second.portals.length, 0)
      })
      assert.equal((await store.read()).position, null)
    } finally {
      first.controller.abort()
      events.emit('stop')
      await running
    }
  })
})
