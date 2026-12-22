// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GetCardAPI } from '../../src/apis/profile/GetCardAPI'
import { PlayerCardSchema, type PlayerCard } from '../../src/apis/profile/objects/PlayerCard'
import { SkinIdSchema } from '../../src/apis/profile/objects/skins/SkinId'
import { RelationsSchema } from '../../src/apis/social/objects/apiTypes/Relations'
import { GetLanInfoAPI } from '../../src/apis/system/GetLanInfoAPI'
import { ReleaseIdSchema } from '../../src/apis/system/objects/ReleaseId'
import { getSessionSnap } from '../../src/app/session/sessionStore'
import { getChatSnap, resetChat, showDockView } from '../../src/features/chat/chatStore'
import { campusIdentities, campusLine } from '../../src/features/profile/campus'
import { AboutBlock, CampusLine } from '../../src/features/profile/components/CampusBadges'
import { CardDialogHost } from '../../src/features/profile/components/CardDialog'
import { SpriteFace } from '../../src/features/profile/components/SpriteFace'
import { closeCard, openCard } from '../../src/features/profile/stores/cardDialogStore'
import { beginCardRead, clearCards, forgetCard, getCardsSnap, rememberCard } from '../../src/features/profile/stores/cardStore'
import { usePlayerNames } from '../../src/features/profile/usePlayerNames'
import { InviteFriend } from '../../src/features/social/InviteFriend'
import { resetSocial, updateSocial } from '../../src/features/social/socialStore'
import * as atlasApi from '../../src/platform/art/spriteAtlas'
import { AccountIdSchema } from '../../src/apis/identity/objects/AccountId'
import type { Outcome } from '../../src/platform/http/Outcome'
import { another, delayed, login, me, now, peer, uuid } from './socialFixtures'

function card(displayName: string, accountId = peer): PlayerCard {
  return PlayerCardSchema.parse({ accountId, handle: 'reader', face: {
    skinId: 'default', displayName, bio: '', tags: ['徒步'], campusIdentity: 'MastersStudent'
  } })
}

beforeEach(() => {
  vi.useFakeTimers({ now })
  login()
})

afterEach(() => {
  cleanup()
  closeCard()
  resetChat()
  resetSocial()
  clearCards()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('缓存阻止并发重复，慢查询不能覆盖成功编辑、失效或退出', () => {
  const pending = beginCardRead(peer, now)
  expect(pending).not.toBeNull()
  expect(beginCardRead(peer, now)).toBeNull()
  const current = card('新名片')
  rememberCard(current)
  pending?.({ kind: 'succeeded', result: card('旧名片') })
  expect(getCardsSnap().get(peer)).toMatchObject({ kind: 'known', card: current, refreshing: false })
  expect(beginCardRead(peer, now + 29_999)).toBeNull()
  const update = beginCardRead(peer, now + 30_000)
  expect(getCardsSnap().get(peer)).toMatchObject({ kind: 'known', card: current, refreshing: true })
  forgetCard(peer)
  update?.({ kind: 'succeeded', result: current })
  expect(getCardsSnap().has(peer)).toBe(false)
  const after = beginCardRead(peer, now)
  clearCards()
  after?.({ kind: 'succeeded', result: current })
  expect(getCardsSnap().size).toBe(0)
})

it('拒绝串号，限流时按服务器等待时间复查，刷新失败仍保留旧卡', () => {
  beginCardRead(peer, now)?.({ kind: 'succeeded', result: card('其他账号', another) })
  expect(getCardsSnap().get(peer)).toMatchObject({ kind: 'unknown', retryAfter: now + 30_000 })
  expect(getCardsSnap().has(another)).toBe(false)
  rememberCard(card('可见'))
  vi.advanceTimersByTime(30_000)
  beginCardRead(peer, Date.now())?.({
    kind: 'failed', failure: { kind: 'command', error: { kind: 'RateLimited', retryAfterMs: 90_000 } }
  })
  expect(getCardsSnap().get(peer)).toMatchObject({
    kind: 'known', refreshing: false, refreshAt: now + 120_000,
    card: { face: { displayName: '可见' } }
  })
  expect(beginCardRead(peer, now + 119_999)).toBeNull()
})

it('多个入口按当前需求查询，重复和乱序不重读，30 秒后仅刷新仍需展示的账号', async () => {
  const read = vi.spyOn(GetCardAPI.prototype, 'send')
    .mockResolvedValueOnce({ kind: 'succeeded', result: card('甲') })
    .mockResolvedValueOnce({ kind: 'succeeded', result: card('乙', another) })
    .mockResolvedValue({ kind: 'succeeded', result: card('甲乙') })
  const first = renderHook(ids => usePlayerNames(ids), { initialProps: [peer, peer, another] })
  const second = renderHook(() => usePlayerNames([peer]))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(read).toHaveBeenCalledTimes(2)
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  first.rerender([another, peer])
  expect(read).toHaveBeenCalledTimes(2)
  first.unmount()
  await act(() => vi.advanceTimersByTimeAsync(20_000))
  expect(read).toHaveBeenCalledTimes(3)
  expect(read.mock.instances[2]).toMatchObject({ input: { accountId: peer } })
  second.unmount()
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(read).toHaveBeenCalledTimes(3)
})

it('人多时名片被限流，整批歇一秒再接着读，不让名字空等半分钟', async () => {
  let budget = 6
  const read = vi.spyOn(GetCardAPI.prototype, 'send').mockImplementation(async function (this: GetCardAPI) {
    return budget-- > 0 ? { kind: 'succeeded', result: card('同学', this['input'].accountId) }
      : { kind: 'failed', failure: { kind: 'command', error: { kind: 'RateLimited', retryAfterMs: 150 } } }
  })
  const ids = Array.from({ length: 10 }, (_, index) => AccountIdSchema.parse(uuid(50 + index)))
  const known = () => ids.filter(id => getCardsSnap().get(id)?.kind === 'known').length
  renderHook(() => usePlayerNames(ids))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(known()).toBe(6)
  const tried = read.mock.calls.length
  await act(() => vi.advanceTimersByTimeAsync(900))
  expect(read).toHaveBeenCalledTimes(tried)
  budget = 10
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(known()).toBe(10)
})

it('账号切换后在途结果不进入新会话的公开缓存', async () => {
  const pending = delayed<Outcome<PlayerCard>>()
  vi.spyOn(GetCardAPI.prototype, 'send').mockReturnValue(pending.promise)
  const { unmount } = renderHook(() => usePlayerNames([peer]))
  await act(() => vi.advanceTimersByTimeAsync(0))
  unmount()
  login(another)
  clearCards()
  pending.finish({ kind: 'succeeded', result: card('旧账号的结果') })
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(getCardsSnap().size).toBe(0)
})

it('后台不读，回到前台最多并发四条，认证失效后停止补入下一批', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const pending = delayed<Outcome<PlayerCard>>()
  const read = vi.spyOn(GetCardAPI.prototype, 'send').mockReturnValue(pending.promise)
  const ids = Array.from({ length: 10 }, (_, index) => AccountIdSchema.parse(uuid(50 + index)))
  renderHook(() => usePlayerNames(ids))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(read).not.toHaveBeenCalled()
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(read).toHaveBeenCalledTimes(4)
  pending.finish({ kind: 'failed', failure: { kind: 'command', error: { kind: 'Unauthenticated' } } })
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(getSessionSnap().kind).toBe('anonymous')
  expect(read).toHaveBeenCalledTimes(4)
})

it('同一皮肤随图集换版重绘南向静止帧，禁用插值并释放独立订阅', () => {
  const skin = SkinIdSchema.parse('default')
  const image = new Image()
  const listeners = new Set<() => void>()
  vi.spyOn(atlasApi, 'subscribeSpriteAtlas').mockImplementation(listener => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  })
  const read = vi.spyOn(atlasApi, 'readSpriteAtlas').mockReturnValue(null)
  const context = { imageSmoothingEnabled: true, drawImage: vi.fn(), clearRect: vi.fn() }
  const proto = HTMLCanvasElement.prototype
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'getContext')
  if (!descriptor) throw new Error('缺少 canvas 上下文入口')
  Object.defineProperty(proto, 'getContext', { configurable: true, value: () => context })
  try {
    const { unmount } = render(<SpriteFace skinId={skin} />)
    expect(screen.getByRole('img').textContent).toBe('default')
    for (const row of [1, 5]) {
      read.mockReturnValue({
        release: ReleaseIdSchema.parse('rel-' + String(row).repeat(64)), image, defaultSkinId: skin,
        rows: new Map([[skin, { row, name: '校友', series: '校园' }]])
      })
      act(() => { for (const listener of listeners) listener() })
      expect(context.drawImage).toHaveBeenLastCalledWith(image, 0, row * 16, 16, 16, 0, 0, 16, 16)
      expect(context.imageSmoothingEnabled).toBe(false)
    }
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('校友')
    unmount()
    expect(listeners.size).toBe(0)
  } finally {
    Object.defineProperty(proto, 'getContext', descriptor)
  }
})

it('学院、身份与长介绍只显示有值的内容，尖括号按原文处理', () => {
  expect(campusIdentities).toHaveLength(5)
  expect(campusLine({ college: '   ', campusIdentity: 'MastersStudent' })).toBe('硕士研究生')
  expect(campusLine({ college: ' 计算机学院 ', campusIdentity: 'Staff' })).toBe('计算机学院 · 教职工')
  const { container, rerender } = render(<><CampusLine face={{}} /><AboutBlock about={'<script>1</script>\n2'} open /></>)
  expect(container.querySelector('script')).toBeNull()
  expect(container.querySelector('details')?.open).toBe(true)
  expect(container.textContent).toContain('<script>1</script>\n2')
  rerender(<AboutBlock about="  " />)
  expect(container.childElementCount).toBe(0)
})

it('名片只允许有效好友私聊，屏蔽后立即撤销，恢复后保留通讯录来源', () => {
  // jsdom 未实现 HTMLDialogElement 的原生模态交互。
  const proto = HTMLDialogElement.prototype
  const original = Object.getOwnPropertyDescriptors(proto)
  Object.defineProperty(proto, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
  Object.defineProperty(proto, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false } })
  try {
    const relations = RelationsSchema.parse({ incoming: [], outgoing: [], friends: [{
      other: peer, tier: { kind: 'Permanent' }, conversation: uuid(25)
    }], circles: [], groups: [], blocked: [] })
    function show(blocked: boolean) {
      updateSocial(state => ({ ...state, relations: {
        kind: 'ready', data: { ...relations, blocked: blocked ? [peer] : [] }
      } }))
    }
    rememberCard(card('同学'))
    showDockView('contacts')
    show(false)
    openCard(peer)
    render(<CardDialogHost />)
    expect(screen.getByTestId('card-dialog-tie').textContent).toBe('永久好友')
    act(() => show(true))
    expect(screen.getByTestId('card-dialog-tie').textContent).toBe('已屏蔽')
    expect(screen.queryByTestId('card-dialog-chat')).toBeNull()
    act(() => show(false))
    fireEvent.click(screen.getByTestId('card-dialog-chat'))
    expect(getChatSnap()).toMatchObject({ open: uuid(25), view: 'contacts' })
    expect(screen.queryByTestId('card-dialog')).toBeNull()
  } finally {
    cleanup()
    Reflect.deleteProperty(proto, 'showModal')
    Reflect.deleteProperty(proto, 'close')
    Object.defineProperties(proto, original)
  }
})

it('局域网无剪贴板权限时选中公开入口，Esc 收起并归还焦点', async () => {
  vi.spyOn(GetLanInfoAPI.prototype, 'send').mockResolvedValue({
    kind: 'succeeded', result: { urls: ['http://192.168.1.6:8765/path?key=hidden'] }
  })
  render(<InviteFriend placement="home" />)
  await act(() => vi.advanceTimersByTimeAsync(0))
  const trigger = screen.getByTestId('invite-friend')
  fireEvent.click(trigger)
  await act(async () => { fireEvent.click(screen.getByTestId('invite-copy')) })
  const input = screen.getByRole('textbox')
  if (!(input instanceof HTMLInputElement)) throw new Error('邀请地址未显示')
  expect(input.value).toBe('http://192.168.1.6:8765')
  expect(input.selectionStart).toBe(0)
  expect(input.selectionEnd).toBe(input.value.length)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByTestId('invite-panel')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})
