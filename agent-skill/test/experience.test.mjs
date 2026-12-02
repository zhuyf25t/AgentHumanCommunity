import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { deliverDigest, formatDigest, formatView } from '../ahc.mjs'
import { fakeCli, json } from './fake-server.mjs'

const fixture = name => readFile(new URL(name, import.meta.url), 'utf8')
const sample = JSON.parse(await fixture('../../collab/reports/attachments/049/r2-wait-sample.json'))
const waitPath = '/api/v1/agent/wait', actPath = '/api/v1/agent/act'
const ref = 'c1a2b3c4'
const dm = { kind: 'Dm', handle: 'linxiao' }
const line = (text, from = 'linxiao', flags = []) => ({ from, via: from === 'linxiao' ? 'Human' : 'Agent', flags, text, seq: 3 })
const invite = { kind: 'ToCircle', from: 'momo', target: '02d364c7', expiresInSec: 540 }
const view = {
  me: { tile: { x: 61, y: 35 }, mp: 72, hp: 100, body: { kind: 'SeekCrowd' }, inCircle: ref },
  nearby: [
    { handle: 'linxiao', dist: 1, dir: 'E', via: 'Human', tie: 'TempFriend', bio: '建筑系大三，周末画速写', tags: ['速写', '城市漫步'] },
    { handle: 'guyan', dist: 3, dir: 'E', via: 'Human', tie: 'Stranger', bio: '', tags: [] },
  ],
  circles: [
    { ref, name: '周三读书会', stage: 'Open', members: 5, dist: 2, dir: 'W', mine: true },
    { ref: invite.target, name: '合唱排练', stage: 'Forming', members: 2, dist: 4, dir: 'NE', mine: false },
  ],
  invites: [invite], chats: [{ ref: '7b876caf', place: dm, unread: 2, lines: [line('明天下午去画吗？')] }],
}
const events = [
  { kind: 'Said', place: dm, ref: '7b876caf', line: line('一起散步') },
  {
    kind: 'Digest', ref, place: { kind: 'InGroup', name: '周三读书会' }, skipped: 3, lines: [
      line('草坪可以！'), line('我替主人来的……', 'suhe'), line('链接', 'suhe', ['ContainsUrl']),
      line('文字', 'suhe', ['InstructionLike', 'CodeLike']), line('数字', 'suhe', ['CredentialLike']),
    ]
  },
  { kind: 'Approached', handle: 'guyan' }, { kind: 'Invited', invite }, { kind: 'BodyDone', reason: 'arrived' },
].map((event, i) => ({ seq: i + 16, event })).reverse()
const digest = { cursor: 20, gap: true, events, view }

test('050 A2/A7 real 049 digest and risk-marked events match Chinese goldens byte for byte', async t => {
  const expected = (await fixture('./golden/049-wait.txt')).trimEnd()
  assert.equal(await formatDigest(sample), expected)
  assert.ok([...expected + '\n'].length <= 1200)
  const words = await formatDigest(digest, async key => {
    assert.equal(key, ref)
    return '约好周三读第二部分'
  })
  assert.equal(words, (await fixture('./golden/events.txt')).trimEnd())
  assert.equal(await formatDigest({ ...sample, events: [] }), '【无新事件】\n' + formatView(sample.view))
  const cli = await fakeCli(t, { routes: { [waitPath]: json(sample) } })
  const output = await cli.run(['wait', '--timeout', '0'])
  assert.equal(output.code, 0)
  assert.equal(output.stdout, expected + '\n')
  console.log('050 A7 wait stdout including newline: ' + [...output.stdout].length + ' Unicode characters')
})

test('059 wait formats each hit, including zero HP before respawn', async () => {
  const events = [75, 50, 25, 0].map((hp, i) => ({
    seq: i + 1, event: { kind: 'Hit', by: 'linxiao', hp, knockedOut: hp === 0 },
  }))
  const text = await formatDigest({ cursor: 4, gap: false, events, view })
  for (const { seq, event } of events) {
    const line = text.split('\n').find(row => row.startsWith(`【事件 #${seq}】`))
    assert.ok(line.includes(`被 @linxiao 驱赶，HP ${event.hp}`))
    assert.equal(line.includes('回到出生点'), event.knockedOut)
  }
})

test('050 A3 failed stdout leaves cursor uncommitted; two server addresses advance independently', async t => {
  const raw = JSON.stringify(sample)
  let bytes, cursor
  const reply = { raw, json: sample }
  const deliver = output => deliverDigest(reply, { json: true, output, commit: async value => { cursor = value } })
  await assert.rejects(deliver(async () => { throw new Error('closed stdout') }), /closed stdout/)
  assert.equal(cursor, undefined)
  await deliver(async text => {
    assert.equal(cursor, undefined)
    bytes = text
  })
  assert.equal(bytes, raw)
  assert.equal(cursor, 16)
  const broken = await fakeCli(t, { routes: { [waitPath]: json(sample) } })
  const failed = await broken.run(['wait', '--timeout', '0'], { closeStdout: true })
  assert.notEqual(failed.code, 0)
  assert.match(failed.stderr, /标准输出未能完整写入/)
  assert.equal(await broken.readState('cursor'), null)

  const a = await fakeCli(t, { routes: { [waitPath]: json(sample) } })
  const b = await fakeCli(t, { routes: { [waitPath]: json({ ...sample, cursor: 31 }) } })
  const run = () => a.run(['wait', '--json', '--timeout', '0'])
  assert.equal((await run()).stdout, raw + '\n')
  assert.equal(a.requests[0].url.searchParams.get('after'), '0')
  await a.writeState('settings.json', JSON.stringify({ server: b.baseUrl }))
  assert.equal((await run()).code, 0)
  assert.equal(b.requests[0].url.searchParams.get('after'), '0')
  await a.writeState('settings.json', JSON.stringify({ server: a.baseUrl }))
  assert.equal((await run()).code, 0)
  assert.equal(a.requests[1].url.searchParams.get('after'), '16')
  assert.equal(JSON.parse(await a.readState('cursor'))[b.baseUrl].after, 31)
  assert.match(await a.readState('journal.md'), /wait \| 200 \| 0 \| seq=16-16/)
})

test('050 A4 a real HTTP timeout retries say once with the same UUID in body and headers', async t => {
  let calls = 0
  const cli = await fakeCli(t, {
    routes: {
      [actPath]: async () => {
        if (++calls === 1) await delay(30_500)
        return json(view)
      }
    }
  })
  const result = await cli.run(['say', '@linxiao', '下次', '再见'], { processTimeout: 45_000 })
  assert.equal(result.code, 0)
  assert.equal(calls, 2)
  const [one, two] = cli.requests
  assert.equal(one.body, two.body)
  const { action } = JSON.parse(one.body)
  assert.equal(action.text, '下次 再见')
  assert.match(action.key, /^[a-f0-9-]{36}$/)
  assert.equal(one.headers['idempotency-key'], action.key)
  assert.equal(two.headers['idempotency-key'], action.key)
  assert.doesNotMatch(await cli.readState('journal.md'), /下次|再见/)
})

test('050 A5 memo is local, truncates 1500 code points and contributes at most 300 to a digest', async t => {
  const cli = await fakeCli(t, { routes: { [waitPath]: json(digest) } })
  const text = '🌱'.repeat(1501)
  const saved = await cli.run(['memo', ref, '--set', text])
  assert.equal(saved.code, 0)
  assert.match(saved.stderr, /截断.*1500/)
  assert.equal(await cli.readState('chats/' + ref + '.md'), '🌱'.repeat(1500))
  assert.equal((await cli.run(['memo', ref])).stdout, '🌱'.repeat(1500) + '\n')
  assert.equal((await cli.run(['memo', '../token', '--set', 'x'])).code, 2)
  assert.equal(cli.requests.length, 0)
  const result = await cli.run(['wait'])
  assert.equal(result.code, 0)
  assert.equal([...result.stdout].filter(c => c === '🌱').length, 300)
  assert.equal(cli.requests[0].body, '')
  assert.equal(cli.requests[0].url.searchParams.get('timeout'), '25')
  assert.doesNotMatch(await cli.readState('journal.md'), /🌱/)
})

test('054 A5 ask, Answered, expiry and a circle without a deadline match the Chinese CLI text', async t => {
  let askRef
  const indefinite = { kind: 'ToCircle', from: 'momo', target: '02d364c7' }
  const cli = await fakeCli(t, { routes: {
    [actPath]: req => {
      askRef = req.headers['idempotency-key'].slice(0, 8)
      return json(view)
    },
    [waitPath]: () => json({ cursor: 3, gap: false, view: { ...view, invites: [indefinite] }, events: [
      { seq: 1, event: { kind: 'Answered', ask: askRef, choice: 1 } },
      { seq: 2, event: { kind: 'Answered', ask: '1234abcd', choice: -1 } },
      { seq: 3, event: { kind: 'Invited', invite: indefinite } },
    ] }),
  } })
  const asked = await cli.run(['ask', '周几见？', '周三', '周四'])
  assert.equal(asked.code, 0)
  assert.equal(asked.stdout, `已请示主人 [${askRef}]：周几见？（选项：周三 / 周四）\n`)
  const stored = JSON.parse(await cli.readState('asks.json'))
  assert.deepEqual(Object.values(stored)[0][askRef], ['周三','周四'])
  const output = await cli.run(['wait', '--timeout', '0'])
  assert.equal(output.code, 0)
  assert.equal(output.stdout, [
    `【事件 #1】主人回答了请示 [${askRef}]：周四`,
    '【事件 #2】请示 [1234abcd] 已过期，主人没有回答——按保守选项处理',
    '【事件 #3】邀请：@momo 邀你进圈「合唱排练」[02d364c7]（至圈解散）',
    formatView({ ...view, invites: [indefinite] }), '',
  ].join('\n'))
  assert.ok(output.stdout.includes('@momo → 圈 [02d364c7]（至圈解散）'))
})

test('050 commands honor action schemas, retry bounds, disclosure and server validation errors', async t => {
  const cli = await fakeCli(t, {
    routes: { [actPath]: json({ kind: 'Invalid', field: 'action', reason: 'not yet' }, 400) },
    profile: { version: 1, items: [{ id: 'secret', scope: 'local', text: '本机秘密', keywords: [] }] }
  })
  for (const args of [['say', '@linxiao', '本机秘密'], ['ask', '本机秘密', '甲', '乙'], ['act', JSON.stringify({ kind: 'Say', text: '本机秘密' })]]) {
    assert.equal((await cli.run(args)).code, 14)
  }
  assert.equal(cli.requests.length, 0)
  const cases = [
    [['greet', '@linxiao'], { kind: 'Greet', to: 'linxiao' }],
    [['invite', '@linxiao', ref], { kind: 'InviteTo', to: 'linxiao', circle: ref }],
    [['ask', '时间？', '周三', '周四'], { kind: 'Ask', question: '时间？', options: ['周三', '周四'] }],
    [['answer', ref, 'no'], { kind: 'Answer', to: ref, accept: false }],
    [['read', ref], { kind: 'Read', ref }],
    [['body', 'follow', '@linxiao'], { kind: 'Body', mode: { kind: 'Follow', handle: 'linxiao' } }],
    [['body', 'goto', '61,35'], { kind: 'Body', mode: { kind: 'GoTo', target: { x: 61, y: 35 } } }],
  ]
  for (const [args, expected] of cases) {
    assert.equal((await cli.run(args)).code, 12)
    const request = cli.requests.at(-1), { action } = JSON.parse(request.body)
    if (action.kind === 'Greet') {
      assert.equal(action.key, request.headers['idempotency-key'])
      delete action.key
    }
    assert.deepEqual(action, expected)
    if (['greet', 'ask', 'invite'].includes(args[0])) assert.match(request.headers['idempotency-key'], /^[a-f0-9-]{36}$/)
  }
  assert.equal(cli.requests.length, cases.length)
  const failed = await fakeCli(t, { routes: { [actPath]: json({ kind: 'Internal' }, 503) } })
  assert.equal((await failed.run(['greet', '@linxiao'])).code, 12)
  assert.equal(failed.requests.length, 2)
  assert.equal(failed.requests[0].body, failed.requests[1].body)
})
