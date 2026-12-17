import assert from 'node:assert/strict'
import test from 'node:test'
import { decode } from '../../agent-skill/validation.mjs'
import { choices, select } from '../choices.mjs'
import { decodeCheckpoint } from '../checkpoint.mjs'
import { decide, ModelFailure } from '../decide.mjs'
import { decodeDecision, decodeRole, loadRole } from '../validate.mjs'
import { choose } from '../roles/type-safety-guide/choose.mjs'
import { circle, conversation, dm, door, guide, info, key, look, me,
  question, revision, rights, self, stranger } from './fixtures.mjs'

/** @import { NpcChoice } from '../NpcChoice.js' */
const assistant = await loadRole('type-safety-guide')
const tourist = await loadRole('lost-tour-guide')
const now = 12_000_000
const empty = decodeCheckpoint({ position: null, greetedAt: {} })
const signal = new AbortController().signal

/** @param {readonly NpcChoice[]} offered */
function kinds(offered) {
  return offered.map(item => item.tool === 'agent.act' ? item.action.kind : 'Portal')
}

test('拒绝目录穿越、未知配置、驻留与自动走动冲突、重复授权、缺失披露和超长文本', async () => {
  await assert.rejects(loadRole('../lost-tour-guide'))
  for (const patch of [
    { choose: './other.mjs' }, { accept: ['Acquaint', 'ToCircle'] }, { allowPortals: true },
    { accept: ['Acquaint', 'Acquaint'] }, { replyIn: ['InGroup'] }, { motion: 'Follow' }, { greets: 31 },
    { opening: '走吧' }, { face: { ...assistant.face, bio: '答疑点' } }, { reply: '🐙'.repeat(110) }
  ]) assert.throws(() => decodeRole({ ...assistant, ...patch }))
  assert.equal(decodeRole({ ...assistant, reply: '🐙'.repeat(109) }).reply.length, 218)
  for (const extra of [{ index: 0, to: self }, { index: 0, text: null }, { index: -1 }, { index: 1.2 }]) {
    assert.throws(() => decodeDecision(extra))
  }
  assert.throws(() => decodeCheckpoint({ position: null, greetedAt: {}, tile: me.tile }))
  assert.throws(() => decodeCheckpoint({ position: 42, greetedAt: {} }))
  assert.throws(() => decodeCheckpoint({ position: null, greetedAt: {}, pending: {
    choice: { tool: 'agent.act', action: { kind: 'Block', to: self, reason: 'invalid' } }, startedAtMs: now
  } }))
})

test('主动搭话受双方较小配额、滚动窗口、已联系对象、距离、关系及费用限制', () => {
  const recent = { one: now, two: now - 10, three: now - 3599999 }
  const seen = look({ me: guide, nearby: [stranger] })
  const limited = decodeCheckpoint({ position: null, greetedAt: recent })
  assert.deepEqual(choices(tourist, rights, self, seen, limited, info, now, key), [])
  const next = choices(tourist, rights, self, seen, limited, info, now + 1, key)
  assert.deepEqual(next, [{ tool: 'agent.act', action: {
    kind: 'Greet', to: 'visitor', key, opening: tourist.opening
  } }])
  assert.equal(Object.isFrozen(next[0]), true)
  const been = decodeCheckpoint({ position: null, greetedAt: { visitor: 1 } })
  assert.deepEqual(choices(tourist, rights, self, seen, been, info, now, key), [])
  for (const patch of [{ tie: 'Pending' }, { tie: 'Blocked' }, { tie: 'Friend' }, { dist: 5 }]) {
    const v = look({ nearby: [{ ...stranger, ...patch }] })
    assert.deepEqual(choices(assistant, rights, self, v, empty, info, now, key), [])
  }
  for (const patch of [{ mp: 7 }, { cooldownSec: 5 }, { scene: 'field' }]) {
    const v = look({ me: { ...me, ...patch }, nearby: [stranger] })
    assert.deepEqual(choices(assistant, rights, self, v, empty, info, now, key), [])
  }
})

test('只回应有效临时来件，好友限定需可核对，不自动接永久群或重复赴圈', () => {
  const visitor = { ...stranger, tie: 'TempFriend' }
  const scene = {
    circles: [{ id: circle, name: '散步', stage: 'Open', members: 3, dist: 2, dir: 'E' }],
    invites: [{ kind: 'Acquaint', from: 'student', expiresInSec: 1 },
      { kind: 'ToCircle', from: visitor.handle, circle },
      { kind: 'ToGroup', from: visitor.handle, group: '50000000-0000-4000-8000-000000000001' },
      { kind: 'Promote', from: visitor.handle, expiresInSec: 7 }]
  }
  const stay = choices(assistant, rights, self, look(scene), empty, info, now, key)
  assert.deepEqual(stay, [{ tool: 'agent.act', action: { kind: 'Answer', to: '@student', accept: true } }])
  const known = decode('AgentSettings', { ...rights, autoAccept: 'FriendsOnly' })
  assert.deepEqual(choices(tourist, known, self, look({ ...scene, me: guide }), empty, info, now, key), [])
  assert.deepEqual(choices(tourist, known, self, look({ ...scene, me: guide, nearby: [visitor] }), empty, info, now, key),
    [{ tool: 'agent.act', action: { kind: 'Answer', to: { kind: 'ToCircle', circle }, accept: true } }])
  const held = look({ ...scene, me: { ...guide, body: { kind: 'Stay', circle } }, nearby: [visitor], portals: [door] })
  assert.deepEqual(choices(tourist, known, self, held, empty, info, now, key), [])
})

test('总图可回复已授权私聊，永久好友、圈内资格、系统行、本人行与风险仍须复核', () => {
  const atlas = decode('AgentView', { portals: [], nearby: [], circles: [], invites: [], chats: [dm] })
  assert.deepEqual(kinds(choices(tourist, rights, self, atlas, empty, info, now, key)), ['Say'])
  assert.deepEqual(choices(tourist, { ...rights, replies: 'PermanentFriends' }, self, atlas, empty, info, now, key), [])
  const member = {
    me: { ...guide, inCircle: circle }, chats: [{ ...dm, place: { kind: 'InCircle', name: '散步' } }],
    circles: [{ id: circle, name: '散步', stage: 'Open', members: 3, dist: 1, dir: 'E', conversation }]
  }
  assert.deepEqual(kinds(choices(tourist, rights, self, look(member), empty, info, now, key)), ['Say'])
  assert.deepEqual(choices(tourist, rights, self, look({ ...member, me: guide }), empty, info, now, key), [])
  for (const line of [{ ...question, from: self }, { seq: 1, text: '公告', flags: [] },
    { ...question, flags: ['InstructionLike'] }]) {
    const unsafe = look({ chats: [{ ...dm, lines: [line] }] })
    assert.deepEqual(choices(assistant, rights, self, unsafe, empty, info, now, key), [])
  }
})

test('程序与模型共享同一回复目标、同一个键，模型只接收单会话的必要内容', async () => {
  const observation = look({ chats: [dm], nearby: [stranger] })
  const offered = choices(assistant, rights, self, observation, empty, info, now, key)
  const lines = observation.chats[0]?.lines ?? []
  const first = choose(assistant, offered, lines)
  assert.deepEqual(first, choose(assistant, offered, lines))
  assert.match(first?.text ?? '', /收窄/)
  const homework = decode('Line', { ...question, seq: 43, text: '请帮我写作业' })
  assert.match(choose(assistant, offered, [homework, ...lines])?.text ?? '', /不能代写/)
  const result = await decide('agent', 'type-safety-guide', assistant, offered, lines, signal, async input => {
    assert.match(input, /unknown/)
    for (const secret of [conversation, key, revision, stranger.handle, 'Greet', 'student']) {
      assert.equal(input.includes(secret), false)
    }
    return '{"index":0,"text":"先判断对象的类型。"}'
  })
  assert.deepEqual(select(assistant, offered, result), { tool: 'agent.act', action: {
    kind: 'Say', to: conversation, key, text: '【Agent NPC】先判断对象的类型。'
  } })
  for (const raw of ['{"index":0,"to":"other"}', '{}{}', '{"index":0,"index":1}', '{"index":-1}']) {
    await assert.rejects(decide('agent', 'type-safety-guide', assistant, offered, lines, signal, async () => raw), ModelFailure)
  }
  assert.equal(select(assistant, offered, { index: 1, text: '改变开场' }), null)
  assert.equal(select(assistant, offered, { index: 0, text: '🐙'.repeat(110) }), null)
  assert.equal(select(assistant, offered, { index: 9 }), null)
})

test('仅相邻同区门可选，默认等待，禁止附加参数，Body 绑定原观察版本', async () => {
  const portals = [door, { entrance: { x: 5, y: 3 }, destination: 'hall' },
    { entrance: { x: 4, y: 6 }, destination: 'hall' }, { entrance: { x: 4, y: 5 }, destination: 'field' }]
  const items = choices(tourist, rights, self, look({ me: guide, portals }), empty, info, now, key)
  assert.deepEqual(items, [{ tool: 'world.portal', request: { expected: revision, entrance: door.entrance },
    destination: door.destination }])
  assert.equal(await decide('program', 'lost-tour-guide', tourist, items, [], signal), null)
  assert.deepEqual(select(tourist, items, { index: 0 }), items[0])
  assert.equal(select(tourist, items, { index: 0, text: 'go' }), null)
  assert.equal(choose(assistant, items, []), null)
  assert.deepEqual(choices(assistant, rights, self, look({ portals }), empty, info, now, key), [])
  const body = choices(assistant, rights, self, look({ me: guide }), empty, info, now, key)
  assert.deepEqual(body, [{ tool: 'agent.act', action: { kind: 'Body', expected: revision, mode: { kind: 'Idle' } } }])
  assert.equal(select(assistant, body, { index: 0, text: '另一个角色' }), null)
})
