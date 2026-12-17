import { it } from 'vitest'
import assert from 'node:assert/strict'
import { routes } from '../../src/platform/http/operations'
import { createRequest } from '../../src/platform/http/createRequest'
import { describeFailure } from '../../src/platform/http/describeFailure'
import { newIdempotencyKey } from '../../src/platform/http/newIdempotencyKey'
import type { Outcome } from '../../src/platform/http/Outcome'
import { LoginAPI } from '../../src/apis/identity/sessions/LoginAPI'
import { LogoutAPI } from '../../src/apis/identity/sessions/LogoutAPI'
import { EnterWorldAPI } from '../../src/apis/world/campus/EnterWorldAPI'
import { GetMeAPI } from '../../src/apis/identity/sessions/GetMeAPI'
import { GetAsksAPI } from '../../src/apis/agent/asks/GetAsksAPI'
import { GetHistoryAPI } from '../../src/apis/chat/GetHistoryAPI'
import { GetGlobalChatAPI } from '../../src/apis/community/global/GetGlobalChatAPI'
import { BrowseDirectoryAPI } from '../../src/apis/profile/BrowseDirectoryAPI'
import { GetCardAPI } from '../../src/apis/profile/GetCardAPI'
import { ConversationIdSchema } from '../../src/apis/chat/objects/ConversationId'
import { MessageSeqSchema } from '../../src/apis/chat/objects/MessageSeq'
import { GlobalEpochSchema } from '../../src/apis/community/objects/global/GlobalEpoch'
import { GlobalSeqSchema } from '../../src/apis/community/objects/global/GlobalLine'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import { LoginRequestSchema } from '../../src/apis/identity/objects/apiTypes/LoginRequest'
import { DirectorySearchTermSchema } from '../../src/apis/profile/objects/apiTypes/DirectorySearchTerm'
import { PilotLeaseIdSchema } from '../../src/apis/realtime/objects/PilotLeaseId'
import { EnterWorldRequestSchema } from '../../src/apis/world/objects/apiTypes/campus/EnterWorldRequest'

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status, headers: { 'content-type': 'Application/JSON; charset=utf-8' }
  })
}

function failureOf(value: Outcome<unknown>, reason: string) {
  assert.equal(value.kind, 'failed')
  assert.equal(value.failure.kind, 'transport')
  assert.equal(value.failure.reason, reason)
}

// Node 独立运行。所有 fetch、地址、超时和随机源替身都在主流程退出前还原。
export async function runHttpTests(): Promise<void> {
  const oldFetch = globalThis.fetch
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  const requests: Request[] = []
  let reply: (req: Request) => Promise<Response> = async () => json([])
  if (!oldLocation) Object.defineProperty(globalThis, 'location', {
    value: new URL('https://example.test'), configurable: true
  })
  globalThis.fetch = async req => {
    assert(req instanceof Request)
    requests.push(req)
    return reply(req)
  }

  const signal = new AbortController().signal
  const id = AccountIdSchema.parse('11111111-1111-4111-a111-111111111111')
  const other = AccountIdSchema.parse('22222222-2222-4222-a222-222222222222')
  const conversation = ConversationIdSchema.parse('33333333-3333-4333-a333-333333333333')
  const lease = PilotLeaseIdSchema.parse('44444444-4444-4444-a444-444444444444')
  const enter = EnterWorldRequestSchema.parse({ zoneId: 'zone-a', expected: 'a'.repeat(32) })
  const credentials = LoginRequestSchema.parse({ email: 'test@example.test', password: 'pass1234' })
  const actor = { via: 'Human', account: { id, email: credentials.email, handle: 'alice' } }
  try {
    const all = Object.values(routes)
    assert.equal(all.length, 62)
    assert.equal(new Set(all.map(r => r.method + ' ' + r.path)).size, 62)
    assert.equal(all.filter(r => r.output === null).length, 12)
    assert.deepEqual(all.filter(r => r.pilot).map(r => r.path).sort(),
      ['enter', 'leave', 'move-to', 'portal', 'repel', 'teleport'].map(s => '/api/v1/world/' + s))
    for (const route of all) {
      assert.ok(route.path.startsWith('/api/v1/'))
      if (route.pilot) {
        assert.equal(route.method, 'POST')
        assert.ok(route.input)
      }
    }

    reply = async () => json(actor)
    assert.deepEqual(await new LoginAPI(credentials).send(), { kind: 'succeeded', result: actor })
    const login = requests[0]
    assert(login)
    assert.equal(login.method, 'POST')
    assert.equal(login.url, location.origin + '/api/v1/identity/login')
    assert.equal(login.headers.get('X-AHC-CSRF'), '1')
    assert.equal(login.headers.get('Content-Type'), 'application/json')
    assert.equal(login.headers.get('X-AHC-Pilot'), null)
    assert.equal(login.headers.get('Authorization'), null)
    assert.equal(login.credentials, 'same-origin')
    assert.equal(login.mode, 'same-origin')
    assert.equal(login.cache, 'no-store')
    assert.equal(login.redirect, 'error')
    assert.deepEqual(await login.json(), credentials)
    const query = createRequest({ operation: 'GetMe' }, signal)
    assert.equal(query.headers.get('X-AHC-CSRF'), null)
    assert.equal(query.body, null)

    const extra = { ...credentials, admin: true }
    failureOf(await new LoginAPI(extra).send(), 'request')
    failureOf(await new GetHistoryAPI({ conversation, limit: 51 }).send(), 'request')
    assert.equal(requests.length, 1)
    for (const invalid of [
      { operation: 'EnterWorld', input: enter }, { operation: 'EnterWorld', input: enter, lease: 'x' },
      { operation: 'GetMe', lease }, { operation: 'GetMe', input: {} },
      { operation: 'Logout', path: '/api/v1/world/enter' }, { operation: 'toString' },
      { operation: 'Login', input: { ...credentials, password: '' } },
      { operation: 'GetCard', input: { accountId: '../login' } },
      { operation: 'GetHistory', input: { conversation, limit: undefined } }
    ]) assert.throws(() => Reflect.apply(createRequest, undefined, [invalid, signal]))

    const directory = new BrowseDirectoryAPI({ q: DirectorySearchTermSchema.parse('a&b=1') })
    reply = async () => json({ cards: [] })
    assert.equal((await directory.send()).kind, 'succeeded')
    const search = new URL(requests.at(-1)?.url ?? '')
    assert.deepEqual([...search.searchParams], [['q', 'a&b=1']])
    const card = { accountId: other, handle: 'alice',
      face: { displayName: 'Alice', skinId: 'default', bio: '', tags: [] } }
    reply = async () => json(card)
    failureOf(await new GetCardAPI({ accountId: id }).send(), 'response')
    assert.equal(requests.at(-1)?.url, location.origin + '/api/v1/profile/card/' + id)
    assert.equal((await new GetCardAPI({ accountId: other }).send()).kind, 'succeeded')

    const mp = { kind: 'NotEnoughMp', required: 25, current: 24.9 }
    reply = async () => json(mp, 422)
    const result = await new EnterWorldAPI(lease, enter).send()
    assert.equal(result.kind, 'failed')
    assert.equal(result.failure.kind, 'command')
    assert.match(describeFailure(result.failure), /24\.9/)
    const spatial = requests.at(-1)
    assert(spatial)
    assert.equal(spatial.headers.get('X-AHC-CSRF'), '1')
    assert.equal(spatial.headers.get('X-AHC-Pilot'), lease)
    assert.deepEqual(await spatial.json(), enter)
    assert.equal(spatial.url.includes(lease), false)
    reply = async () => json(mp, 401)
    failureOf(await new EnterWorldAPI(lease, enter).send(), 'response')
    reply = async () => json({ ...mp, current: -1 }, 422)
    failureOf(await new EnterWorldAPI(lease, enter).send(), 'response')
    reply = async () => json({ kind: 'RateLimited', retryAfterMs: 1201 }, 429)
    const limited = await new GetMeAPI().send()
    assert.equal(limited.kind, 'failed')
    assert.match(describeFailure(limited.failure), /2 秒/)
    reply = async () => new Response(null, { status: 204 })
    assert.deepEqual(await new LogoutAPI().send(), { kind: 'succeeded', result: undefined })
    assert.equal(requests.at(-1)?.headers.has('Content-Type'), false)
    assert.equal(requests.at(-1)?.body, null)
    failureOf(await new GetMeAPI().send(), 'response')
    reply = async () => json({})
    failureOf(await new LogoutAPI().send(), 'response')
    reply = async () => new Response('not JSON', { status: 429 })
    failureOf(await new GetMeAPI().send(), 'response')
    reply = async () => new Response('{', { headers: { 'Content-Type': 'application/json' } })
    failureOf(await new GetMeAPI().send(), 'response')

    const when = '2026-12-17T12:00:00.000Z'
    const ask = { question: 'choose', options: ['A', 'B'], askedAt: when,
      expiresAt: '2026-12-17T12:30:00.000Z' }
    const six = Array.from({ length: 6 }, (_, i) => ({ ...ask, id: id.slice(0, -1) + i }))
    reply = async () => json(six.slice(0, 5))
    assert.equal((await new GetAsksAPI().send()).kind, 'succeeded')
    reply = async () => json(six)
    failureOf(await new GetAsksAPI().send(), 'response')

    const message = (seq: number) => ({
      conversation, seq, author: { kind: 'System' }, body: 'ok', flags: [], sentAt: when
    })
    const messages = (n: number) => Array.from({ length: n }, (_, i) => message(n - i))
    const history = new GetHistoryAPI({ conversation })
    reply = async () => json(messages(20))
    assert.equal((await history.send()).kind, 'succeeded')
    reply = async () => json(messages(21))
    failureOf(await history.send(), 'response')
    reply = async () => json(messages(50))
    assert.equal((await new GetHistoryAPI({ conversation, limit: 50 }).send()).kind, 'succeeded')
    reply = async () => json(messages(51))
    failureOf(await new GetHistoryAPI({ conversation, limit: 50 }).send(), 'response')
    reply = async () => json(messages(2))
    failureOf(await new GetHistoryAPI({ conversation, limit: 1 }).send(), 'response')
    failureOf(await new GetHistoryAPI({ conversation, before: MessageSeqSchema.parse(2) }).send(), 'response')
    for (const bad of [[message(0)], [message(1), message(2)], [message(2), message(2)],
      [message(3), message(2.5)], [{ ...message(1), conversation: id }]]) {
      reply = async () => json(bad)
      failureOf(await history.send(), 'response')
    }
    const epoch = GlobalEpochSchema.parse(id)
    const line = { epoch, from: id, handle: 'alice', seq: 2, at: when, text: 'hi' }
    reply = async () => json({ epoch, lines: [line], gate: { kind: 'Allowed' } })
    failureOf(await new GetGlobalChatAPI({ epoch, after: GlobalSeqSchema.parse(2) }).send(), 'response')
    assert.equal((await new GetGlobalChatAPI({ epoch: GlobalEpochSchema.parse(other), after: GlobalSeqSchema.parse(2) }).send()).kind, 'succeeded')

    reply = async () => { throw new Error('private failure text') }
    const previous = requests.length
    const offline = await new LoginAPI(credentials).send()
    failureOf(offline, 'network')
    assert.equal(JSON.stringify(offline).includes('private'), false)
    assert.equal(requests.length, previous + 1)
    const cancel = new AbortController()
    cancel.abort()
    failureOf(await history.send(cancel.signal), 'aborted')
    assert.equal(requests.length, previous + 1)
    const lost = new AbortController()
    reply = req => new Promise((_, reject) => req.signal.addEventListener('abort', () => reject()))
    const pending = history.send(lost.signal)
    lost.abort()
    failureOf(await pending, 'aborted')

    // 把定时器临时换成手动时钟，确保在响应体读取期间超时也不会重发。
    const original = globalThis.setTimeout
    let fire: () => void = () => { throw new Error('未启动时钟') }
    try {
      Object.defineProperty(globalThis, 'setTimeout', {
        value: (callback: () => void, delay: number) => {
          assert.equal(delay, 15000)
          fire = callback
          return 0
        }, configurable: true, writable: true
      })
      reply = async req => new Response(new ReadableStream<Uint8Array>({
        start(stream) {
          req.signal.addEventListener('abort', () => stream.error(new Error('timeout')))
        }
      }))
      const before = requests.length
      const reading = history.send()
      await Promise.resolve()
      fire()
      failureOf(await reading, 'timeout')
      assert.equal(requests.length, before + 1)
    } finally {
      globalThis.setTimeout = original
    }
    const keys = new Set(Array.from({ length: 200 }, () => newIdempotencyKey()))
    assert.equal(keys.size, 200)
    for (const key of keys) assert.match(key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  } finally {
    globalThis.fetch = oldFetch
    if (!oldLocation) Reflect.deleteProperty(globalThis, 'location')
  }
}

it('HTTP 的参数、状态、超时、取消及异常传输', runHttpTests)
