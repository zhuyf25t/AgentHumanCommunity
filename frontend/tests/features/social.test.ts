// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetInboxAPI } from '../../src/apis/chat/GetInboxAPI'
import { InboxEntrySchema, type InboxEntry } from '../../src/objects/chat/apiTypes/InboxEntry'
import { MessageSchema } from '../../src/objects/chat/Message'
import { RespondFriendAPI } from '../../src/apis/social/RespondFriendAPI'
import { RespondGroupAPI } from '../../src/apis/social/RespondGroupAPI'
import { RelationsSchema, type Relations } from '../../src/objects/social/apiTypes/Relations'
import { CircleSchema } from '../../src/objects/social/Circle'
import { GroupSchema } from '../../src/objects/social/Group'
import { InvitationSchema } from '../../src/objects/social/Invitation'
import { GetRelationsAPI } from '../../src/apis/social/GetRelationsAPI'
import { TileSchema } from '../../src/objects/world/Tile'
import { getChatSnap, openThread, resetChat, updateHistory } from '../../src/pages/stores/chat/chatStore'
import { afterClear } from '../../src/pages/functions/chat/history'
import { applyRelationEvent } from '../../src/pages/functions/social/applyRelationEvent'
import { insideCircle, nameError, phaseLabel } from '../../src/pages/functions/social/circlePhase'
import { invitationKey, invitationText, pendingInvites } from '../../src/pages/functions/social/invitation'
import { inviteUrls, isPrivateHost, isPublicInvite } from '../../src/pages/functions/social/inviteUrls'
import { codePoints, remainingLabel, socialErrorText } from '../../src/pages/functions/social/socialText'
import { useInvitationReply } from '../../src/pages/hooks/social/useInvitationReply'
import { useSocialSync } from '../../src/pages/hooks/social/useSocialSync'
import { applySocialRelay, getSocialSnap, resetSocial, updateSocial } from '../../src/pages/stores/social/socialStore'
import type { Outcome } from '../../src/system/api/Outcome'
import { another, at, delayed, login, me, now, peer, uuid } from './socialFixtures'

const empty = RelationsSchema.parse({ friends: [], groups: [], circles: [], incoming: [], outgoing: [], blocked: [] })
const first = InvitationSchema.parse({ from: peer, to: me, subject: { kind: 'Acquaint' }, expiresAt: at(60000) })
const entry = InboxEntrySchema.parse({ channel: { kind: 'Direct' }, conversation: uuid(7), unread: 0 })
const message = MessageSchema.parse({ seq: 12, conversation: entry.conversation, sentAt: at(0),
  author: { kind: 'Player', id: peer, via: 'Human' }, body: '你好', flags: [] })
const circle = CircleSchema.parse({
  id: uuid(5), conversation: uuid(6), creator: peer, scene: 'school', center: { x: 10, y: 10 },
  phase: { kind: 'Proposed', expiresAt: at(1) }, members: [peer, me], name: '散步'
})

beforeEach(() => {
  vi.useFakeTimers({ now })
  login()
  updateSocial(state => ({ ...state, relations: { kind: 'ready', data: empty }, inbox: { kind: 'ready', data: [entry] } }))
})

afterEach(() => {
  cleanup()
  resetSocial()
  resetChat()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

export async function checkInviteAndRelations(): Promise<void> {
  const request = delayed<Outcome<Relations>>()
  const api = vi.spyOn(RespondFriendAPI.prototype, 'send').mockReturnValue(request.promise)
  const refresh = vi.fn()
  const left = renderHook(() => useInvitationReply(refresh))
  const right = renderHook(() => useInvitationReply(refresh))
  const send = { kind: 'InvitationSent', invitation: first } satisfies Parameters<typeof applyRelationEvent>[2]
  applySocialRelay(me, { kind: 'Social', event: send })
  const reply = () => left.result.current.reply(first, true)
  let answer: ReturnType<typeof reply> | undefined
  act(() => { answer = reply() })
  expect(right.result.current.pending(first)).toBe(true)
  expect(await right.result.current.reply(first, false)).toBeNull()
  expect(api).toHaveBeenCalledTimes(1)
  applySocialRelay(me, { kind: 'Social', event: { kind: 'InvitationClosed', invitation: first, accepted: false } })
  await act(async () => {
    request.finish({ kind: 'failed', failure: { kind: 'command', error: { kind: 'Conflict', reason: 'alreadyFriends' } } })
    expect(await answer).toMatchObject({ kind: 'failed' })
  })
  expect(await reply()).toBeNull()
  expect(api).toHaveBeenCalledTimes(1)
  expect(getSocialSnap().relations).toEqual({ kind: 'ready', data: empty })
  const read = vi.spyOn(GetRelationsAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: empty })
  vi.spyOn(GetInboxAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: [] })
  renderHook(() => useSocialSync(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(read).toHaveBeenCalledTimes(1)
  expect(getSocialSnap().relations).toEqual({ kind: 'ready', data: empty })
  expect(getSocialSnap().inbox.kind).toBe('empty')
}

it('两个入口共享锁，撤回后冲突和旧点击不能复活请求或建立好友关系', checkInviteAndRelations)

it('失效群邀请只移除对应条目，搭话申请不受影响', async () => {
  const toGroup = InvitationSchema.parse({ from: peer, to: me, subject: { kind: 'ToGroup', group: uuid(27) } })
  const friends = vi.spyOn(RespondFriendAPI.prototype, 'send')
  const groups = vi.spyOn(RespondGroupAPI.prototype, 'send').mockResolvedValue({
    kind: 'failed', failure: { kind: 'command', error: { kind: 'NotFound', what: 'invitation' } }
  })
  updateSocial(state => ({ ...state, relations: { kind: 'ready', data: {
    ...empty, incoming: [toGroup, first]
  } } }))
  const refresh = vi.fn()
  const { result } = renderHook(() => useInvitationReply(refresh))
  await act(async () => {
    expect(await result.current.reply(toGroup, false)).toMatchObject({ kind: 'failed' })
  })
  expect(groups.mock.instances[0]).toMatchObject({ input: { group: uuid(27), accept: false } })
  expect(friends).not.toHaveBeenCalled()
  expect(getSocialSnap().relations).toMatchObject({ data: { incoming: [first], circles: [] } })
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('相关好友变化先停止使用旧授权，不相关事件不影响当前关系', () => {
  const event = { kind: 'FriendshipChanged', a: another, b: peer } satisfies Parameters<typeof applyRelationEvent>[2]
  expect(applySocialRelay(me, { kind: 'Social', event }).social).toBe(false)
  expect(getSocialSnap().relations.kind).toBe('ready')
  expect(applySocialRelay(me, { kind: 'Social', event: { ...event, a: me } }).social).toBe(true)
  expect(getSocialSnap().relations.kind).toBe('loading')
})

it('旧答复不能移除新送达的同目标请求，换号后的回执无效', async () => {
  const request = delayed<Outcome<Relations>>()
  const api = vi.spyOn(RespondFriendAPI.prototype, 'send').mockReturnValue(request.promise)
  const refresh = vi.fn()
  const { result } = renderHook(() => useInvitationReply(refresh))
  const second = InvitationSchema.parse({ ...first, expiresAt: at(90000) })
  applySocialRelay(me, { kind: 'Social', event: { kind: 'InvitationSent', invitation: first } })
  await act(async () => {
    const promise = result.current.reply(first, true)
    applySocialRelay(me, { kind: 'Social', event: { kind: 'InvitationSent', invitation: second } })
    request.finish({ kind: 'succeeded', result: empty })
    await promise
  })
  expect(getSocialSnap().relations).toMatchObject({ data: { incoming: [second] } })
  const late = delayed<Outcome<Relations>>()
  api.mockReturnValue(late.promise)
  await act(async () => {
    const promise = result.current.reply(second, true)
    login(another)
    late.finish({ kind: 'succeeded', result: empty })
    expect(await promise).toBeNull()
  })
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('同一人的群邀请按具体目标和表决期限区分，解散留档与作废名单有别', () => {
  const a = InvitationSchema.parse({ from: peer, to: me, subject: { kind: 'ToGroup', group: uuid(21) }, expiresAt: at(1) })
  const b = InvitationSchema.parse({ from: peer, to: me, subject: { kind: 'ToGroup', group: uuid(22) } })
  expect(invitationKey(a)).not.toBe(invitationKey(b))
  expect(pendingInvites([a, b], now + 1)).toEqual([b])
  expect(invitationText(a, [])).toContain('投票')
  expect(invitationText(b, [])).not.toContain('投票')
  const initial = { ...empty, incoming: [a, b] }
  const closed = applyRelationEvent(initial, me, { kind: 'InvitationClosed', invitation: a, accepted: false })
  expect(closed.relations?.incoming).toEqual([b])
  expect(initial.incoming).toEqual([a, b])
  const group = GroupSchema.parse({ id: uuid(21), owner: peer, conversation: uuid(23), name: '棋社',
    members: [peer, me], phase: { kind: 'Dissolved' } })
  const kept = applyRelationEvent(empty, me, { kind: 'GroupChanged', group })
  expect(kept.relations?.groups).toEqual([group])
  const deleted = applyRelationEvent(kept.relations, me, { kind: 'GroupChanged', group: { ...group, members: [] } })
  expect(deleted.relations?.groups).toEqual([])
})

it('无关邀请不触发同步，异地圈变化只请求附近刷新，离开时移除圈', () => {
  const unrelated = InvitationSchema.parse({ ...first, to: another })
  const ignored = applySocialRelay(me, { kind: 'Social', event: { kind: 'InvitationSent', invitation: unrelated } })
  expect(ignored).toEqual({ social: false, nearby: false })
  expect(applySocialRelay(me, { kind: 'Social', event: {
    kind: 'CircleChanged', circle: { ...circle, members: [peer] }
  } })).toEqual({ social: false, nearby: true })
  expect(applyRelationEvent(null, me, { kind: 'CircleChanged', circle })).toEqual({ relations: null, refresh: true })
  const next = applyRelationEvent({ ...empty, circles: [circle] }, me, {
    kind: 'CircleChanged', circle: { ...circle, members: [peer] }
  })
  expect(next.relations?.circles).toEqual([])
})

it('重复推送只合并一条，旧收件箱不可覆盖预览，清空点以前的消息不复活', async () => {
  const old = delayed<Outcome<readonly InboxEntry[]>>()
  const latest = delayed<Outcome<readonly InboxEntry[]>>()
  const inbox = vi.spyOn(GetInboxAPI.prototype, 'send').mockReturnValueOnce(old.promise).mockReturnValue(latest.promise)
  vi.spyOn(GetRelationsAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: empty })
  renderHook(() => useSocialSync(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  updateHistory(entry.conversation, history => ({ ...history }))
  const push = () => applySocialRelay(me, { kind: 'Chat', event: { kind: 'Posted', message } })
  expect(push().social).toBe(true)
  expect(push().social).toBe(false)
  expect(getChatSnap().histories.get(entry.conversation)?.messages).toEqual([message])
  old.finish({ kind: 'succeeded', result: [] })
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(inbox).toHaveBeenCalledTimes(2)
  expect(getSocialSnap().inbox).toMatchObject({ data: [{ last: message, unread: 0 }] })
  latest.finish({ kind: 'succeeded', result: [{ ...entry, last: message, unread: 1 }] })
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(getSocialSnap().inbox).toMatchObject({ data: [{ unread: 1 }] })
  updateHistory(entry.conversation, history => afterClear(history, message.seq))
  updateSocial(state => ({ ...state, inbox: { kind: 'empty' } }))
  expect(push().social).toBe(false)
  expect(getSocialSnap().inbox.kind).toBe('empty')
})

it('单方失败时保留另一份快照，同轮确认失权后才清除历史', async () => {
  const relation = vi.spyOn(GetRelationsAPI.prototype, 'send').mockResolvedValue({
    kind: 'failed', failure: { kind: 'transport', reason: 'network', message: '连接中断' }
  })
  vi.spyOn(GetInboxAPI.prototype, 'send').mockResolvedValue({ kind: 'succeeded', result: [] })
  openThread(entry.conversation)
  const { result } = renderHook(() => useSocialSync(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(getSocialSnap()).toMatchObject({ relations: { kind: 'failed' }, inbox: { kind: 'empty' } })
  expect(getChatSnap().open).toBe(entry.conversation)
  relation.mockResolvedValue({ kind: 'succeeded', result: empty })
  result.current()
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(getChatSnap().open).toBeNull()
})

it('刷新被限流时正在聊的会话留在原处并很快重试，待核实的关系不因此放行', async () => {
  const limited = { kind: 'failed', failure: { kind: 'command', error: { kind: 'RateLimited', retryAfterMs: 96 } } } as const
  const relation = vi.spyOn(GetRelationsAPI.prototype, 'send').mockResolvedValue(limited)
  const inbox = vi.spyOn(GetInboxAPI.prototype, 'send').mockResolvedValue(limited)
  openThread(entry.conversation)
  renderHook(() => useSocialSync(me))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(relation).toHaveBeenCalledTimes(1)
  expect(getSocialSnap()).toMatchObject({ relations: { kind: 'ready', data: empty }, inbox: { kind: 'ready', data: [entry] } })
  expect(getChatSnap().open).toBe(entry.conversation)
  updateSocial(state => ({ ...state, relations: { kind: 'loading' } }))
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(relation).toHaveBeenCalledTimes(2)
  expect(getSocialSnap().relations.kind).toBe('failed')
  relation.mockResolvedValue({ kind: 'succeeded', result: empty })
  inbox.mockResolvedValue({ kind: 'succeeded', result: [entry] })
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  expect(getSocialSnap()).toMatchObject({ relations: { kind: 'ready' }, inbox: { kind: 'ready' } })
})

it('按整格和秒边界判断圈状态，所有用户文本按码点计数', () => {
  expect(insideCircle(TileSchema.parse({ x: 14, y: 10 }), circle, 4)).toBe(true)
  expect(insideCircle(TileSchema.parse({ x: 14, y: 11 }), circle, 4)).toBe(false)
  expect(phaseLabel(circle.phase, now)).toContain('1 秒')
  expect(phaseLabel(circle.phase, now + 1)).toBe('处理中')
  expect(codePoints('😀'.repeat(500))).toBe(500)
  expect(nameError(' ' + '😀'.repeat(24) + ' ')).toBeNull()
  expect(nameError('😀'.repeat(25))).toBeTruthy()
  expect(remainingLabel(at(61000), now)).toBe('1 分 01 秒')
  expect(remainingLabel(at(-50), now)).toBe('0 秒')
  expect(remainingLabel(at(3600_000), now)).toBe('1 小时 0 分')
  expect(remainingLabel(at(86398_000), now)).toBe('23 小时 59 分')
  expect(remainingLabel(at(90000_000), now)).toBe('1 天 1 小时')
  expect(socialErrorText({ kind: 'transport', reason: 'network', message: '内部异常' }, now)).not.toContain('内部异常')
})

it('仅分享私网或 HTTPS 公网来源，去重，移除凭据，拒绝回环和非法地址', () => {
  expect(isPrivateHost('172.31.255.255')).toBe(true)
  expect(isPrivateHost('192.168.1.999')).toBe(false)
  expect(isPrivateHost('172.32.1.1')).toBe(false)
  const urls = inviteUrls(['http://user:pass@192.168.1.8:8765/a?token=1#abc',
    'http://192.168.1.8:8765', 'https://campus.example.org/path', 'http://example.org'], 'https://localhost')
  expect(urls).toEqual(['http://192.168.1.8:8765', 'https://campus.example.org'])
  expect(isPublicInvite(urls)).toBe(false)
  expect(isPublicInvite(['https://192.168.0.1'])).toBe(false)
  expect(isPublicInvite([])).toBe(false)
  expect(inviteUrls(['https://127.1', 'https://[::1]', 'oops'], 'https://localhost:5173')).toEqual([])
  expect(isPublicInvite(inviteUrls([], 'https://campus.example.org'))).toBe(true)
})
