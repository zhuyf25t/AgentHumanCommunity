// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentSettingsDefaults } from '../../src/apis/agent/objects/settings/AgentSettings'
import { OwnerAskSchema } from '../../src/apis/agent/objects/owner/OwnerAsk'
import { ConversationIdSchema } from '../../src/apis/chat/objects/ConversationId'
import { ActorSchema, type Actor } from '../../src/apis/identity/objects/Actor'
import { PairingCodeIssuedSchema } from '../../src/apis/identity/objects/apiTypes/PairingCodeIssued'
import { GetMeAPI } from '../../src/apis/identity/sessions/GetMeAPI'
import { CardFaceSchema } from '../../src/apis/profile/objects/CardFace'
import { SkinSchema } from '../../src/apis/profile/objects/skins/Skin'
import { installSessionBoundary } from '../../src/app/session/sessionBoundary'
import {
  expireSession, getSessionSnap, getSessionVersion, isAccount, retrySession, setSession, useSessionLapsed
} from '../../src/app/session/sessionStore'
import { returnPath, returnState } from '../../src/app/navigation/returnPath'
import { useLoadSession, verifySession } from '../../src/app/session/useLoadSession'
import { addAsk, getAsksSnap } from '../../src/features/agent/askStore'
import { getChatSnap, openThread, updateHistory } from '../../src/features/chat/chatStore'
import { beginCardRead, getCardsSnap, rememberCard } from '../../src/features/profile/stores/cardStore'
import { prepareSettings } from '../../src/pages/AgentPage/functions/settings'
import { getPairingCode, rememberPairingCode } from '../../src/pages/AgentPage/pairingCodeStore'
import { cardDraft, projectCard, validateCard } from '../../src/pages/CardPage/functions/cardForm'
import { directoryStatus, searchTerm } from '../../src/pages/DirectoryPage/functions/directorySearch'
import type { Outcome } from '../../src/platform/http/Outcome'

function human(n: number) {
  const actor = ActorSchema.parse({
    via: 'Human',
    account: { id: 'c08618bf-87bd-48b8-92ca-a49ee7891ae' + n, handle: 'tester' + n, email: 'tester' + n + '@local.invalid' }
  })
  return { ...actor, via: 'Human' } satisfies Actor
}
const alice = human(1)
const bob = human(2)
const me = alice.account.id
const face = CardFaceSchema.parse({ displayName: '小雨', skinId: 'default', bio: '', tags: ['画画'] })
const timeout = { kind: 'failed', failure: { kind: 'transport', reason: 'timeout', message: '读取超时' } } satisfies Outcome<Actor>
const expired = { kind: 'failed', failure: { kind: 'command', error: { kind: 'Unauthenticated' } } } satisfies Outcome<Actor>
let stop: () => void

beforeEach(() => {
  stop = installSessionBoundary()
  setSession({ kind: 'signedIn', actor: alice })
})
afterEach(() => {
  cleanup()
  setSession({ kind: 'anonymous' }, 'check')
  stop()
  vi.restoreAllMocks()
})

it('账号、名片和设置各自校验', () => {
  const draft = { ...cardDraft(face), tags: ' 画画，画画 ' }
  expect(validateCard(projectCard(draft, face), face.skinId, []).kind).toBe('invalid')
  expect(draft.tags).toBe(' 画画，画画 ')
  expect(prepareSettings({ ...agentSettingsDefaults, greets: 30, circles: 10 }).kind).toBe('valid')
  expect(prepareSettings({ ...agentSettingsDefaults, greets: 31 }).kind).toBe('invalid')
  expect(prepareSettings({ ...agentSettingsDefaults, circles: 11 }).kind).toBe('invalid')
})

it('目录区分等待、读取、非法输入和失败', () => {
  expect(searchTerm(' @alice ')).toEqual({ kind: 'filter', q: 'alice' })
  expect(directoryStatus('a', { kind: 'editing', page: null })).toBe('waiting')
  expect(directoryStatus('a', { kind: 'loading', page: null, number: 1 })).toBe('loading')
  expect(directoryStatus('a', { ...timeout, page: null, number: 1 })).toBe('failed')
  expect(directoryStatus('a'.repeat(21), { kind: 'editing', page: null })).toBe('invalid')
})

it('同一登录被动复查保留票据，切换用户同步清空并丢弃旧请求', async () => {
  const version = getSessionVersion()
  const issued = PairingCodeIssuedSchema.parse({ code: 'A2B3C4D5', expiresAt: new Date(Date.now() + 60_000).toISOString() })
  rememberPairingCode(me, issued, false)
  const conversation = ConversationIdSchema.parse('af176d13-01df-41ce-926f-262106a12d1e')
  openThread(conversation)
  updateHistory(conversation, history => history)
  addAsk(OwnerAskSchema.parse({
    id: '2823662b-4fec-41b6-94c9-bde2ffadcaa8', question: '可以聊天吗？', options: ['可以', '稍后'],
    askedAt: new Date().toISOString(), expiresAt: issued.expiresAt
  }))
  const complete = beginCardRead(me, Date.now())
  expect(complete).not.toBeNull()
  vi.spyOn(GetMeAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: alice })
  expect(await verifySession()).toBe(true)
  expect(getSessionVersion()).toBe(version)
  expect(getPairingCode(me)?.kind).toBe('issued')
  expect(getChatSnap().histories.size).toBe(1)
  expect(getAsksSnap()).toHaveLength(1)
  setSession({ kind: 'signedIn', actor: bob })
  expect(getPairingCode(me)).toBeNull()
  expect(getChatSnap().open).toBeNull()
  expect(getChatSnap().histories.size).toBe(0)
  expect(getAsksSnap()).toHaveLength(0)
  expect(getCardsSnap().size).toBe(0)
  const other = bob.account.id
  beginCardRead(other, Date.now())
  complete?.({ kind: 'succeeded', result: { accountId: me, handle: alice.account.handle, face } })
  expect(getCardsSnap().has(me)).toBe(false)
  expect(getCardsSnap().get(other)).toEqual({ kind: 'loading' })
  expect(isAccount(me, version)).toBe(false)
  expect(expireSession(expired.failure, me, version)).toBe(false)
  setSession({ kind: 'signedIn', actor: alice })
  expect(expireSession(expired.failure, me, version)).toBe(false)
  expect(expireSession(timeout.failure, me, getSessionVersion())).toBe(false)
  expect(expireSession(expired.failure, me, getSessionVersion())).toBe(true)
  expect(getSessionSnap().kind).toBe('anonymous')
})

it('只在登录中途失效时提醒，自己登出或重新登录后不提醒', () => {
  const { result } = renderHook(useSessionLapsed)
  expect(result.current).toBe(false)
  act(() => { expireSession(expired.failure, me, getSessionVersion()) })
  expect(result.current).toBe(true)
  act(() => setSession({ kind: 'anonymous' }, 'check'))
  expect(result.current).toBe(true)
  act(() => setSession({ kind: 'signedIn', actor: alice }))
  expect(result.current).toBe(false)
  act(() => setSession({ kind: 'anonymous' }))
  expect(result.current).toBe(false)
})

it('登录后只回站内的页面', () => {
  expect(returnPath(returnState('/people'))).toBe('/people')
  for (const state of [null, undefined, 'x', {}, { from: 3 }, { from: '//evil.example' }, { from: '/\\evil.example' },
    { from: 'https://evil.example' }, { from: '/login' }, { from: '/register' }]) expect(returnPath(state)).toBe('/')
})

it('旧登录的复核不得覆盖新结果，并发复核共用一次请求', async () => {
  retrySession()
  let complete: (result: Outcome<Actor>) => void = () => { throw new Error('未发起读取') }
  const request = vi.spyOn(GetMeAPI.prototype, 'send').mockImplementation(() => new Promise(resolve => { complete = resolve }))
  const first = verifySession()
  const second = verifySession()
  expect(request).toHaveBeenCalledTimes(1)
  setSession({ kind: 'signedIn', actor: bob })
  complete(expired)
  expect(await Promise.all([first, second])).toEqual([false, false])
  expect(getSessionSnap()).toEqual({ kind: 'signedIn', actor: bob })
})

it('后台网络异常暂停重连，首次异常允许重试，拒绝非人类身份', async () => {
  const request = vi.spyOn(GetMeAPI.prototype, 'send').mockResolvedValue(timeout)
  expect(await verifySession()).toBe(false)
  expect(getSessionSnap().kind).toBe('signedIn')
  retrySession()
  renderHook(() => useLoadSession())
  await act(async () => { await Promise.resolve() })
  expect(getSessionSnap().kind).toBe('failed')
  request.mockResolvedValueOnce({ kind: 'succeeded', result: { ...alice, via: 'Agent' } })
  await act(async () => { retrySession() })
  expect(getSessionSnap().kind).toBe('failed')
  request.mockResolvedValueOnce(expired)
  await act(async () => { retrySession() })
  expect(getSessionSnap().kind).toBe('anonymous')
})

it('可选皮肤随授权变化而刷新，原件不再授权时仍可编辑文字', () => {
  const owl = SkinSchema.parse({ id: 'agent.owl', name: '夜枭', series: '访客' })
  const edit = { ...face, skinId: owl.id }
  expect(validateCard(edit, face.skinId, [owl]).kind).toBe('valid')
  expect(validateCard(edit, face.skinId, []).kind).toBe('invalid')
  expect(validateCard({ ...edit, bio: '修改文字' }, owl.id, []).kind).toBe('valid')
})

it('新名片先到，迟到的旧名片不得恢复已撤销的皮肤', () => {
  const read = beginCardRead(me, Date.now())
  const card = { accountId: me, handle: alice.account.handle, face }
  rememberCard(card)
  read?.({ kind: 'succeeded', result: { ...card, face: CardFaceSchema.parse({ ...face, skinId: 'agent.owl' }) } })
  expect(getCardsSnap().get(me)).toMatchObject({ kind: 'known', card })
})
