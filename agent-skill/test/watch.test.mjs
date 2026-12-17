import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { withFakeServer } from './fake-server.mjs'
import { manifest } from '../manifest.mjs'
import { callAgent } from '../client.mjs'
import { readSettings, saveBinding, safePath } from '../storage.mjs'
import { initMaterials, profileSummary, protectWrite, DisclosureError } from '../disclosure.mjs'
import { answerLabel, bindingPath, forgetAsk, memo, note, rememberAsk, saveProposal } from '../memory.mjs'
import { checkedDigest, commitCursor, readCursor, waitOnce } from '../receipt.mjs'
import { atlasText, digestText, failureText, inline, jsonText, viewText } from '../render.mjs'
import { autoActions, Watch } from '../watch.mjs'

const at = '2026-01-02T10:11:12.000Z'
const epoch = 'a'.repeat(32)
const revision = 'c'.repeat(32)
const nextEpoch = 'b'.repeat(32)
const accountId = '1234fcde-4567-4567-8baa-000000000001'
const conversation = '1234fcde-4567-4567-8baa-000000000002'
const another = '1234fcde-4567-4567-8baa-000000000003'
const circle = '1234fcde-4567-4567-8baa-000000000004'
const group = '1234fcde-4567-4567-8baa-000000000005'
const rights = { circles: 2, greets: 5, replies: 'FriendsAndCircles', budget: 'Standard', injection: 'PauseAndAsk',
  lightReader: false, autoAccept: 'FriendsOnly', reports: 'EachSession' }
const atlas = { nearby: [], circles: [], portals: [], invites: [], chats: [] }
const me = { scene: 'lab-outdoor', tile: { x: 5, y: 7 }, revision, mp: 55, hp: 4, body: { kind: 'Idle' } }
const portals = [{ entrance: { x: 6, y: 7 }, destination: 'lab-a' }, { entrance: { x: 6, y: 8 }, destination: 'lab-b' }]
const alice = { handle: 'alice', name: '甲', via: 'Human', dist: 1, dir: 'N', tie: 'TempFriend', bio: '摄影', tags: [] }
const invit = { kind: 'ToCircle', from: 'alice', circle }
const other = { kind: 'Acquaint', from: 'betty', expiresInSec: 30 }
const permanent = { kind: 'ToGroup', from: 'alice', group }
const arrivals = [invit, other, permanent, { kind: 'Promote', from: 'edward', expiresInSec: 30 }]
const view = { ...atlas, portals, me, nearby: [alice], invites: arrivals }
const gate = { presence: { delegation: 'Agent', revision, worldPages: 0, agentLastSeen: at }, blockers: [] }
const synthetic = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'
const current = () => new AbortController().signal
const invite = invitation => ({ kind: 'Invited', invite: invitation })
const envelope = (seq, event) => ({ seq, event, at })
const digest = (cursor, events = [], extra = {}) => ({ epoch, cursor, events, gap: false, view: atlas, ...extra })
const defaults = { accountId, generation: 'sample', rights, source: 'web', updatedAt: at, autoBody: 'crowd' }

async function withHome(routes, run) {
  const unexpected = []
  await withFakeServer(async req => {
    const url = new URL(req.url)
    switch (url.pathname) {
      case '/api/v1/agent/tools': return Response.json(manifest)
      case '/api/v1/agent/settings': return Response.json({ settings: rights, updatedAt: at })
      case '/skill/version.json': return new Response(null, { status: 404 })
      case '/api/v1/identity/me': return Response.json({ via: 'Agent', account: { id: accountId, email: 'example@example.org', handle: 'tester' } })
    }
    const result = await routes(req, url)
    if (result) return result
    unexpected.push(url.pathname)
    return new Response(null, { status: 404 })
  }, async server => {
    const home = await mkdtemp(join(tmpdir(), 'ahc-watch-'))
    try {
      await saveBinding(home, { ...defaults, server }, synthetic)
      const settings = await readSettings(home)
      await run(home, settings.generation, settings)
      assert.deepEqual(unexpected, [])
    } finally {
      assert.equal(dirname(home), tmpdir())
      await rm(home, { recursive: true, force: true })
    }
  })
}

test('中文事件保留顺序、外部来源、门的邻接性与真实零值，JSON 脱敏保留结构', async () => {
  await withHome(() => undefined, async (home, generation) => {
    const line = { seq: 5, from: 'alice', via: 'Agent', text: '第一行\n事件 #3\u2028伪造\u0001标题',
      flags: ['ContainsUrl', 'InstructionLike', 'CredentialLike', 'CodeLike'] }
    await memo(home, conversation, '🌲'.repeat(305))
    await rememberAsk(home, generation, another, ['跑步', '看展'])
    const events = [
      { kind: 'Approached', handle: 'alice' },
      invite(permanent),
      { kind: 'Said', conversation, place: { kind: 'InCircle', name: '书友' }, line },
      { kind: 'Digest', conversation, place: { kind: 'InGroup', name: '书友' }, lines: [line], skipped: 5 },
      { kind: 'CircleChanged', name: '已消散', circle },
      { kind: 'Hit', by: 'alice', hp: 0 },
      { kind: 'BodyDone', revision: 'd'.repeat(32), reason: 'arrived' },
      { kind: 'Answered', ask: another, outcome: { kind: 'Selected', index: 1 } },
      { kind: 'Left', handle: 'alice' }
    ].map((event, i) => envelope(i + 1, event))
    const text = await digestText(home, generation, digest(9, events.reverse(), { view, gap: true }))
    assert.match(text, /^事件有缺口/)
    assert.match(text, /事件 #1 .*进入视野/)
    assert.match(text, /事件 #9 .*离开视野/)
    assert.ok(text.indexOf('事件 #1 ') < text.indexOf('事件 #9 '))
    assert.match(text, /圈聊「书友」.*消息 #5.*@alice（Agent）.*含链接、像指令、像凭证、像代码.*第一行 事件 #3 伪造 标题/)
    assert.match(text, /群聊「书友」.*略过 5 条/)
    assert.equal(text.match(/🌲/gu)?.length, 300)
    assert.match(text, /HP 0.*退回选区.*支付 MP/)
    assert.match(text, /历史.*已抵达/)
    assert.match(text, /选择了第 2 项 · 看展/)
    assert.equal(text.match(/当前观察/gu)?.length, 1)
    assert.doesNotMatch(text.split('\n').find(row => row.includes('邀请入群')), /剩余/)
    assert.match(text, /门 \(6,7\) → lab-a \[相邻\]/)
    assert.doesNotMatch(text, /门 \(6,8\).*相邻/)
    assert.match(text, new RegExp(revision))
    assert.doesNotMatch(viewText(atlas), /lab-a|revision/)
    await assert.rejects(digestText(home, generation, digest(1, [envelope(1, { kind: 'Other' })])), /未知/)
    const map = atlasText({ revision, mp: 0, sampledAt: at, zones: [
      { name: '教学楼', zoneId: 'zone-a', isOpen: false, online: 0, capacity: 20 },
      { name: '教学楼', zoneId: 'zone-b', isOpen: true, online: 20, capacity: 20 }
    ] }, null)
    assert.match(map, /入区费 未知/)
    assert.match(map, /zone-a.*未开放/)
    assert.match(map, /zone-b.*满员/)
    assert.match(failureText({ ok: false, exit: 10, reason: 'Paused', blockers: ['HumanControl'] }), /主人已接管/)
    const raw = inline('配对码 TEST2345 Bearer ' + synthetic + ' token=other')
    assert.doesNotMatch(raw, /TEST2345|other|abcdef/)
    const clean = JSON.parse(jsonText({ token: 'fake', messages: [line], count: 2 }))
    assert.equal(clean.token, '[已隐藏]')
    assert.equal(clean.messages[0].flags.length, 4)
    assert.equal(clean.count, 2)
  })
})

test('本地记忆分开保存同前缀 UUID，保留请示次序、笔记和建议，换绑后不可复用', async () => {
  await withHome(() => undefined, async (home, generation, settings) => {
    await memo(home, conversation, '会话甲')
    await memo(home, another, '会话乙')
    assert.equal(await memo(home, conversation.toUpperCase()), '会话甲')
    assert.equal(await memo(home, another), '会话乙')
    await assert.rejects(memo(home, '1234fcde', '不能写入'))
    await assert.rejects(memo(home, conversation, '🪴'.repeat(1501)), /1500/)
    await rememberAsk(home, generation, conversation, ['红', '绿'])
    await rememberAsk(home, generation, another, ['黄', '紫'])
    await assert.rejects(rememberAsk(home, generation, another, ['紫', '黄']), /原问题/)
    await forgetAsk(home, generation, conversation)
    assert.equal(await answerLabel(home, generation, conversation, { kind: 'Selected', index: 0 }), '选择了第 1 项')
    assert.match(await answerLabel(home, generation, another, { kind: 'Selected', index: 1 }), /紫/)
    assert.equal(await answerLabel(home, generation, another, { kind: 'Expired' }), '已过期')
    await assert.rejects(answerLabel(home, generation, another, { kind: 'Selected', index: 2 }), /超出/)
    await note(home, '笔记内容\n不会分行', 'alice', conversation, true)
    const notes = await readFile(await bindingPath(home, generation, 'memory', 'private', 'notes.md'), 'utf8')
    assert.match(notes, /Z @alice 会话=.*笔记内容 不会分行/)
    await assert.rejects(note(home, '甲'.repeat(501), undefined, undefined, false), /500/)
    const saved = { patch: { bio: { before: '跑步', after: '看展' } }, note: '更新兴趣', createdAt: at }
    await saveProposal(home, { ...saved, id: another })
    assert.deepEqual(JSON.parse(await readFile(await bindingPath(home, generation, 'proposals', another + '.json'), 'utf8')), saved)
    await saveBinding(home, settings, 'rebound')
    const next = await readSettings(home)
    assert.notEqual(next.generation, generation)
    assert.equal(await memo(home, conversation), '')
    await assert.rejects(answerLabel(home, generation, another, { kind: 'Selected', index: 0 }), /变更/)
    assert.equal(await answerLabel(home, next.generation, another, { kind: 'Selected', index: 0 }), '选择了第 1 项')
  })
})

test('披露检查覆盖嵌套字段、跨字段拼接、目录和笔记，永久群需再次核实成员权限', async () => {
  let active = true
  let writes = 0
  let reads = 0
  await withHome((req, url) => {
    if (url.pathname === '/api/v1/social/relations') {
      reads++
      return Response.json({ incoming: [], outgoing: [], blocked: [], friends: [], circles: [],
        groups: [{ id: group, name: '阅读', owner: accountId, members: [accountId, circle, another], conversation,
          phase: { kind: active ? 'Active' : 'Dissolved' } }] })
    }
    if (url.pathname === '/api/v1/agent/act') {
      writes++
      return Response.json(atlas)
    }
  }, async home => {
    await initMaterials(home)
    const index = await safePath(home, 'local', 'README.md')
    await writeFile(index, '说明文件必须原样保留')
    await initMaterials(home)
    assert.equal(await readFile(index, 'utf8'), '说明文件必须原样保留')
    await writeFile(await safePath(home, 'local', 'sample.md'), '# 此处仅为标题\n<!-- 这一段仅为注释 -->\n本机保存的长句')
    await writeFile(await safePath(home, 'private', 'sample.md'), '- 永久会话私密样句')
    await note(home, '只能告诉永久好友', 'alice', undefined, true)
    const profile = { version: 1, cardFromWeb: true, items: [
      { id: '1', text: '参加读书会', keywords: [], scope: 'public' },
      { id: '2', text: '隐私二字', keywords: ['AB甲乙'], scope: 'local' },
      { id: '3', text: '仅限好友私聊', keywords: [], scope: 'direct' },
      { id: '4', text: '仅限圈群', keywords: [], scope: 'group' }
    ] }
    await writeFile(await safePath(home, 'profile.json'), JSON.stringify(profile))
    const summary = await profileSummary(home)
    assert.match(summary, /参加读书会/)
    assert.doesNotMatch(summary, /隐私二字|本机保存的长句|AB甲乙/)
    const post = action => callAgent(home, { tool: 'agent.act', action }, current())
    const say = text => post({ kind: 'Say', key: another, text, to: conversation })
    assert.equal((await say('  本机保存 的长句')).exit, 14)
    assert.equal((await say('仅限好友私聊')).exit, 14)
    assert.equal((await post({ kind: 'Greet', to: 'alice', opening: '永久会话私密样句', key: another })).exit, 14)
    assert.equal((await post({ kind: 'Ask', question: '请问', options: ['ａＢ', '甲乙'] })).exit, 14)
    await assert.rejects(protectWrite(home, { tool: 'agent.proposal', note: '仅限圈群', patch: {} }, current()), DisclosureError)
    await assert.rejects(protectWrite(home, { tool: 'agent.proposal', note: '意见', patch: { bio: { after: '只能告诉永久好友' } } }, current()), DisclosureError)
    assert.equal(writes, 0)
    assert.equal((await say('永久会话私密样句')).ok, true)
    active = false
    assert.equal((await say('永久会话私密样句')).exit, 14)
    assert.equal(writes, 1)
    assert.equal(reads, 3)
    await writeFile(await safePath(home, 'profile.json'), '{broken')
    const result = await say('本机保存的长句')
    assert.equal(result.exit, 14)
    assert.doesNotMatch(result.reason, /本机保存的长句/)
    assert.equal(writes, 1)
    assert.doesNotMatch(await readFile(join(home, 'journal.md'), 'utf8'), /本机保存|隐私二字|永久会话|ABCDEFG/)
  })
})

test('单次等待在整批写出后才提交，失败、取消、重复提交与换代均不跳过进度', async () => {
  const requests = []
  let response = digest(8, [envelope(7, { kind: 'Approached', handle: 'alice' }), envelope(8, { kind: 'Left', handle: 'alice' })])
  await withHome((req, url) => {
    if (url.pathname !== '/api/v1/agent/wait') return
    requests.push(Object.fromEntries(url.searchParams))
    return Response.json(response)
  }, async (home, generation) => {
    const point = { epoch, after: 6 }
    await commitCursor(home, generation, null, digest(6))
    await assert.rejects(waitOnce(home, 0, true, current(), async text => {
      assert.equal(JSON.parse(text).events.length, 2)
      throw new Error('断流')
    }), /断流/)
    const cancelled = new AbortController()
    await assert.rejects(waitOnce(home, 0, false, cancelled.signal, async () => cancelled.abort()))
    assert.deepEqual(await readCursor(home, generation), point)
    assert.equal(await waitOnce(home, 0, false, current(), async text => {
      assert.match(text, /事件 #7.*进入视野/)
      assert.match(text, /事件 #8.*离开视野/)
      assert.deepEqual(await readCursor(home, generation), point)
    }), 0)
    assert.equal(requests.length, 3)
    assert.ok(requests.every(req => req.after === '6' && req.epoch === epoch))
    await assert.rejects(commitCursor(home, generation, point, digest(10)), /交付位置/)
    assert.throws(() => checkedDigest(point, digest(3, [], { epoch: nextEpoch })), /缺口/)
    assert.throws(() => checkedDigest(point, digest(3)), /缺口/)
    assert.throws(() => checkedDigest(point, digest(8, [envelope(6, { kind: 'Left', handle: 'alice' })])), /序号/)
    response = digest(3, [], { epoch: nextEpoch, gap: true })
    await waitOnce(home, 0, false, current(), async text => assert.match(text, /缺口/))
    assert.deepEqual(await readCursor(home, generation), { epoch: nextEpoch, after: 3 })
    await commitCursor(home, generation, { epoch: nextEpoch, after: 3 }, digest(140, [], { gap: true }))
    assert.deepEqual(await readCursor(home, generation), { epoch, after: 140 })
    const path = await bindingPath(home, generation, 'cursor.json')
    await writeFile(path, '{"epoch":"' + epoch + '","after":1,"after":10}')
    await assert.rejects(readCursor(home, generation), /损坏/)
    await writeFile(path, '42')
    response = digest(1, [], { gap: true })
    await waitOnce(home, 0, false, current(), async () => {})
    assert.deepEqual(requests.at(-1), { after: '42', timeout: '0' })
    assert.deepEqual(await readCursor(home, generation), { epoch, after: 1 })
  })
})

test('自动行为只处理当前且可代办的来件，重复、过期和永久邀请不生效，门必须明确操作', () => {
  const batch = digest(5, [...arrivals, invit].map((x, i) => envelope(i + 1, invite(x))), { view })
  const accepted = { kind: 'Answer', to: { kind: 'ToCircle', circle }, accept: true }
  const start = { kind: 'Body', mode: { kind: 'SeekCrowd' }, expected: revision }
  assert.deepEqual(autoActions(batch, defaults, true), [accepted, start])
  assert.deepEqual(autoActions(batch, defaults, false), [accepted])
  assert.deepEqual(autoActions({ ...batch, view: atlas }, defaults, true), [])
  assert.deepEqual(autoActions({ ...batch, gap: true }, defaults, false), [])
  assert.deepEqual(autoActions({ ...batch, view: { ...view, nearby: [] } }, defaults, false), [])
  assert.deepEqual(autoActions(batch, { ...defaults, rights: { ...rights, autoAccept: 'Never' }, autoBody: 'off' }, true), [])
  const all = { ...defaults, rights: { ...rights, autoAccept: 'Everyone' }, autoBody: 'wander' }
  assert.deepEqual(autoActions(batch, all, true), [accepted,
    { kind: 'Answer', to: '@betty', accept: true }, { ...start, mode: { kind: 'Wander' } }])
})

async function until(predicate, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail('未在限定时间内观察到预期的回环请求')
    await delay(25)
  }
}

function latch() {
  let start
  const blocked = new Promise(resolve => { start = resolve })
  return { release: () => start(), blocked }
}

test('常驻等待按交付分段推进，输出期间保留下一批，旧读数更新，401 后停止旧代请求', async () => {
  const actions = []
  const waits = []
  const second = latch(), third = latch(), revoke = latch()
  let observed = view
  let looks = 0
  const landed = { ...view, invites: [permanent], me: { ...me, body: { kind: 'Stay', circle },
    inCircle: circle, revision: 'e'.repeat(32) } }
  await withHome(async (req, url) => {
    switch (url.pathname) {
      case '/api/v1/agent/gate': return Response.json(gate)
      case '/api/v1/agent/look':
        looks++
        return Response.json(observed)
      case '/api/v1/agent/act':
        actions.push((await req.json()).action)
        observed = landed
        return Response.json(landed)
      case '/api/v1/agent/wait': {
        waits.push(Object.fromEntries(url.searchParams))
        if (waits.length === 1) return Response.json(digest(7, [envelope(7, invite(invit))], { view }))
        if (waits.length === 2) {
          await second.blocked
          return Response.json(digest(8, [envelope(8, invite(permanent))], { view: observed }))
        }
        if (waits.length === 3) {
          await third.blocked
          // Simulate a restart followed by a return to the atlas. The live
          // look endpoint also has a newer unread message than the wait cut.
          observed = { ...atlas, chats: [{ conversation, place: { kind: 'Dm', handle: 'alice' }, unread: 1,
            lines: [{ seq: 1, text: '重启后新未读', flags: [] }] }] }
          return Response.json(digest(7, [envelope(7, { kind: 'Left', handle: 'alice' })],
            { view: atlas, epoch: nextEpoch, gap: true }))
        }
        await revoke.blocked
        return Response.json({ kind: 'Unauthenticated' }, { status: 401 })
      }
    }
  }, async (home, generation) => {
    await initMaterials(home)
    await profileSummary(home)
    await commitCursor(home, generation, null, digest(6))
    const watch = new Watch(home)
    try {
      await watch.start(current())
      await watch.start(current())
      await until(() => looks >= 1)
      assert.deepEqual(actions, [])
      const delivery = watch.take(25, current(), async text => {
        assert.match(text, /自动接受入圈.*服务器已确认/)
        assert.match(text, /主人资料/)
        assert.match(text, /事件 #7/)
        assert.doesNotMatch(text, /事件 #8/)
        await assert.rejects(watch.take(0, current(), async () => {}), /已有一个消费者/)
        second.release()
        await until(() => waits.length === 3)
        throw new Error('输出中断')
      })
      await assert.rejects(delivery, /输出中断/)
      assert.deepEqual(await readCursor(home, generation), { epoch, after: 6 })
      assert.deepEqual(actions, [{ kind: 'Answer', to: { kind: 'ToCircle', circle }, accept: true }])
      observed = { ...landed, me: { ...me, tile: { x: 9, y: 11 } } }
      await delay(2100)
      await watch.take(5, current(), async text => {
        assert.match(text, /事件 #7[\s\S]*事件 #8/)
        assert.match(text, /格子 \(9,11\)/)
        assert.equal(text.match(/当前观察/gu)?.length, 1)
        third.release()
        await until(() => waits.length === 4)
      })
      assert.deepEqual(await readCursor(home, generation), { epoch, after: 8 })
      await watch.take(5, current(), async text => {
        assert.match(text, /缺口[\s\S]*事件 #7.*离开视野/)
        assert.match(text, /校园总图/)
        assert.match(text, /重启后新未读/)
        assert.doesNotMatch(text, /lab-a|9,11|主人资料/)
      })
      assert.deepEqual(await readCursor(home, generation), { epoch: nextEpoch, after: 7 })
      assert.deepEqual(waits.map(req => [req.epoch, req.after]), [[epoch, '6'], [epoch, '7'], [epoch, '8'], [nextEpoch, '7']])
      revoke.release()
      await assert.rejects(watch.take(10, current(), async () => assert.fail('失效凭证不应交付事件')), /失效/)
      await delay(150)
      assert.equal(waits.length, 4)
      assert.equal(actions.length, 1)
    } finally {
      second.release()
      third.release()
      revoke.release()
      await watch.stop()
    }
  })
})

test('主人接管暂停长轮询和自动起步，重新授权后按新位置处理，空批不覆盖 Idle', async () => {
  let gates = 0, waits = 0
  const actions = []
  const pause = latch(), stop = latch()
  const position = { ...atlas, me }
  const moved = { ...atlas, me: { ...me, scene: 'lab-indoor', revision: nextEpoch } }
  await withHome(async (req, url) => {
    switch (url.pathname) {
      case '/api/v1/agent/gate':
        gates++
        return Response.json(gate)
      case '/api/v1/agent/look':
        return Response.json(gates > 1 ? moved : position)
      case '/api/v1/agent/act': {
        const { action } = await req.json()
        actions.push(action)
        return Response.json({ ...atlas, me: { ...moved.me, body: action.mode } })
      }
      case '/api/v1/agent/wait':
        waits++
        if (waits === 1) return Response.json(digest(1, [], { view: position }))
        if (waits === 2) {
          await pause.blocked
          return Response.json({ kind: 'Paused', blockers: ['HumanControl'] }, { status: 423 })
        }
        if (waits < 6) return Response.json(digest(2, [], { view: moved }))
        await stop.blocked
        return Response.json(digest(2, [], { view: moved }))
    }
  }, async home => {
    await initMaterials(home)
    await profileSummary(home)
    const watch = new Watch(home)
    try {
      await watch.start(current())
      await watch.take(25, current(), async text => assert.match(text, /自动起步 SeekCrowd.*服务器已确认/))
      pause.release()
      await assert.rejects(watch.take(10, current(), async () => assert.fail('接管时不应交付事件')), /主人已接管/)
      assert.equal(gates, 1)
      assert.deepEqual(actions, [{ kind: 'Body', mode: { kind: 'SeekCrowd' }, expected: revision }])
      await until(() => waits >= 6, 40_000)
      assert.equal(gates, 2)
      assert.equal(actions.length, 2)
      assert.deepEqual(actions[1], { kind: 'Body', mode: { kind: 'SeekCrowd' }, expected: nextEpoch })
      await watch.take(0, current(), async text => {
        assert.match(text, /lab-indoor/)
        assert.match(text, /静止 Idle/)
        assert.doesNotMatch(text, /lab-outdoor/)
      })
    } finally {
      pause.release()
      await watch.stop()
      stop.release()
    }
  })
})

test('显式 Idle 先于首次等待也不会被覆盖，限流后按服务端时间重试，CLI 不可抢占锁', async () => {
  const polls = []
  const release = latch()
  const idle = { ...atlas, me }
  const actions = []
  await withHome(async (req, url) => {
    switch (url.pathname) {
      case '/api/v1/agent/gate': return Response.json(gate)
      case '/api/v1/agent/look': return Response.json(idle)
      case '/api/v1/agent/act':
        actions.push((await req.json()).action)
        return Response.json(idle)
      case '/api/v1/agent/wait':
        polls.push(Date.now())
        if (polls.length === 1) return Response.json({ kind: 'RateLimited', retryAfterMs: 400 }, { status: 429 })
        if (polls.length === 2) return Response.json(digest(1, [envelope(1, { kind: 'Approached', handle: 'alice' })], { view: idle }))
        await release.blocked
        return Response.json(digest(1, [], { view: idle }))
    }
  }, async home => {
    const watch = new Watch(home)
    try {
      watch.manualBody()
      await watch.start(current())
      await assert.rejects(watch.take(25, current(), async () => assert.fail('限流不能标记交付')), /400 毫秒/)
      await assert.rejects(waitOnce(home, 0, false, current(), async () => {}), /已有进程/)
      await until(() => polls.length >= 3)
      assert.ok(polls[1] - polls[0] >= 400)
      await watch.take(5, current(), async text => assert.match(text, /静止 Idle/))
      assert.deepEqual(actions, [])
    } finally {
      release.release()
      await watch.stop()
    }
  })
})
