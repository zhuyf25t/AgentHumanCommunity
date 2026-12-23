// @vitest-environment jsdom
import { transferableAbortController } from 'node:util'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountIdSchema } from '@/apis/identity/objects/AccountId'
import { RespondFriendAPI } from '@/apis/social/friends/RespondFriendAPI'
import { RelationsSchema } from '@/apis/social/objects/apiTypes/Relations'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { AvatarViewSchema } from '@/apis/world/objects/avatars/AvatarView'
import { ZoneCountSchema } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '@/apis/world/objects/campus/ZoneId'
import { resetSocial, updateSocial } from '@/features/social/socialStore'
import { resetLiveWorld } from '@/features/world/stores/liveWorldStore'
import { FirstSteps } from '@/pages/WorldPage/components/FirstSteps'
import { AtlasToday } from '@/pages/WorldPage/components/CampusAtlas/AtlasToday'
import { ZoneNotes } from '@/pages/WorldPage/components/CampusAtlas/ZoneNotes'
import { AtlasStroll } from '@/pages/WorldPage/components/CampusAtlas/AtlasStroll'
import { InspectNote } from '@/pages/WorldPage/components/WorldViewport/InspectNote'
import { OccupiedNotice } from '@/pages/WorldPage/components/control/OccupiedNotice'
import { PlayerPopover } from '@/pages/WorldPage/components/social/PlayerPopover'
import { markRead } from '@/pages/WorldPage/functions/map/readNotes'
import { openVolume } from '@/pages/WorldPage/functions/map/volume'
import { todayNote } from '@/pages/WorldPage/functions/map/todayNote'
import { describeArtFailure } from '@/platform/art/describeArtFailure'
import { fixtures } from '../../apis/samples'
import { connect, revision, rules, signIn, tile } from './worldFixtures'

const target = AccountIdSchema.parse(fixtures.b)
vi.mock('@/features/world/components/CampusBackdrop', () => ({ CampusBackdrop: () => null }))

beforeEach(() => {
  vi.stubGlobal('AbortController', transferableAbortController().constructor)
  vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value(this: HTMLDialogElement) { this.open = true }
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value(this: HTMLDialogElement) { this.open = false }
  })
  signIn()
})
afterEach(() => {
  cleanup()
  resetLiveWorld()
  resetSocial()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('Esc 只合上查看卡片，不会传给走路；组字时不理会', () => {
  const close = vi.fn()
  const walk = vi.fn()
  window.addEventListener('keydown', walk)
  const view = render(<InspectNote place="大礼堂外" seen={{ read: 2, total: 5 }} text="风从草坪上过。" onWalk={null} onClose={close} />)
  expect(view.getByTestId('inspect-seen').textContent).toBe('看过 2 / 5 处')
  fireEvent.keyDown(document.body, { key: 'Escape', isComposing: true })
  expect(close).not.toHaveBeenCalled()
  walk.mockClear()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
  expect(walk).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: 'w' })
  expect(walk).toHaveBeenCalledTimes(1)
  window.removeEventListener('keydown', walk)
})

it('整图时点一下走近，走近后点地图不再触发；标出自己所在的片区', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  const here = ZoneIdSchema.parse('open')
  const data = {
    image: new Image(), release: ReleaseIdSchema.parse('rel-' + '2'.repeat(64)), width: 100, height: 120,
    regions: [{ zoneId: here, polygon: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }] }]
  }
  const approach = vi.fn()
  const view = render(<AtlasStroll data={data} near={false} here={here} approach={approach} />)
  fireEvent.click(view.getByTestId('atlas-picture'), { clientX: 10, clientY: 10 })
  expect(approach).toHaveBeenCalledTimes(1)
  expect(view.getByTestId('atlas-here').textContent).toBe('你在这一片')
  view.rerender(<AtlasStroll data={data} near here={null} approach={approach} />)
  fireEvent.click(view.getByTestId('atlas-picture'))
  expect(approach).toHaveBeenCalledTimes(1)
  expect(view.queryByTestId('atlas-here')).toBeNull()
})

it('今日一处只选中片区，不替人进场；读过之后标出来', async () => {
  const zones = [ZoneCountSchema.parse({ zoneId: 'taoli', name: '桃李园', online: 0, capacity: 25, isOpen: true }),
    ZoneCountSchema.parse({ zoneId: 'main', name: '主楼', online: 0, capacity: 25, isOpen: false })]
  const choose = vi.fn()
  const view = render(<AtlasToday zones={zones} disabled={false} choose={choose} />)
  const button = await view.findByTestId('atlas-today')
  fireEvent.click(button)
  expect(choose).toHaveBeenCalledExactlyOnceWith('taoli')
  expect(view.queryByTestId('atlas-today-read')).toBeNull()
  const now = new Date()
  const note = await todayNote(['taoli'], [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-'))
  if (!note) throw new Error('没有挑出文字')
  expect(button.textContent).toContain(note.text)
  markRead(AccountIdSchema.parse(fixtures.a), note.scene, note.text)
  view.unmount()
  expect((await render(<AtlasToday zones={zones} disabled={false} choose={choose} />).findByTestId('atlas-today-read')).textContent).toContain('去看过了')
})

it('进入卡片写明这一片有几处文字，看过的能翻出来，没看过的不剧透', async () => {
  const zone = ZoneIdSchema.parse('taoli')
  const volume = await openVolume(zone) ?? {}
  const total = Object.values(volume).reduce((sum, lines) => sum + Object.keys(lines).length, 0)
  connect()
  const first = render(<ZoneNotes zone={zone} name="桃李园" />)
  expect((await first.findByText(/藏着/)).textContent).toContain(total + ' 处文字')
  expect(first.queryByTestId('atlas-found')).toBeNull()
  first.unmount()
  const [scene, lines] = Object.entries(volume)[0] ?? []
  for (const text of Object.values(lines ?? {}).slice(0, 2)) markRead(AccountIdSchema.parse(fixtures.a), SceneIdSchema.parse(scene), text)
  markRead(AccountIdSchema.parse(fixtures.a), SceneIdSchema.parse(scene), '地图后来改掉的一句')
  const second = render(<ZoneNotes zone={zone} name="桃李园" />)
  fireEvent.click(await second.findByTestId('atlas-found'))
  expect(second.getByTestId('atlas-notes').textContent).toBe(`${total} 处文字，看过 2 处`)
  const list = second.getByTestId('found-notes').textContent
  const [one, two, hidden] = Object.values(lines ?? {})
  for (const text of [one, two]) expect(list).toContain(text)
  expect(list).not.toContain(hidden)
  expect(list).toContain(`还有 ${total - 2} 处没遇见`)
  fireEvent.click(second.getByRole('button', { name: '关闭' }))
  expect(second.queryByTestId('found-notes')).toBeNull()
})

it('在别处游玩时先给接管，也能不接管去看消息', () => {
  const view = render(<MemoryRouter><OccupiedNotice takeOver={() => true} /></MemoryRouter>)
  const actions = [...view.getByTestId('occupied-notice').querySelectorAll('a,button')]
  expect(actions[0]).toBe(view.getByTestId('take-over'))
  expect(actions[1]?.getAttribute('href')).toBe('/home')
})

it('离得远时可以走过去，走近后换成搭话', () => {
  const { frame } = connect()
  const other = (x: number) => AvatarViewSchema.parse({ ...fixtures.avatar, accountId: target, tile: tile(x, 5) })
  updateSocial(old => ({ ...old, relations: { kind: 'ready', data: RelationsSchema.parse({
    ...fixtures.relations, friends: [], incoming: [], outgoing: [], blocked: [], circles: []
  }) } }))
  const far = 5 + Math.ceil(rules.interactRadius) + 3
  act(() => { frame({ kind: 'Roster', revision, avatars: [other(far)] }) })
  const approach = vi.fn()
  const close = vi.fn()
  const card = () => <PlayerPopover accountId={target} at={{ x: 100, y: 100 }} onClose={close} refresh={vi.fn()} onApproach={approach} />
  const view = render(card())
  expect(view.getByTestId('popover-greet').matches(':disabled')).toBe(true)
  fireEvent.click(view.getByTestId('popover-approach'))
  expect(approach).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  act(() => { frame({ kind: 'Roster', revision, avatars: [other(6)] }) })
  expect(view.queryByTestId('popover-approach')).toBeNull()
  expect(view.getByTestId('popover-greet').matches(':enabled')).toBe(true)
})

it('对方先来搭话时直接接受；举报写到一半，Esc 先放下输入框', async () => {
  const { frame } = connect()
  act(() => { frame({ kind: 'Roster', revision, avatars: [AvatarViewSchema.parse({ ...fixtures.avatar, accountId: target, tile: tile(6, 5) })] }) })
  updateSocial(old => ({ ...old, relations: { kind: 'ready', data: RelationsSchema.parse({
    ...fixtures.relations, friends: [], outgoing: [], blocked: [], circles: [],
    incoming: [{ from: target, to: fixtures.a, subject: { kind: 'Acquaint' }, expiresAt: new Date(Date.now() + 60_000).toISOString() }]
  }) } }))
  const answer = vi.spyOn(RespondFriendAPI.prototype, 'send').mockReturnValue(new Promise(() => undefined))
  const close = vi.fn()
  const view = render(<PlayerPopover accountId={target} at={{ x: 100, y: 100 }} onClose={close} refresh={vi.fn()} onApproach={vi.fn()} />)
  expect(view.queryByTestId('popover-greet')).toBeNull()
  fireEvent.click(view.getByTestId('popover-accept'))
  fireEvent.click(view.getByTestId('popover-accept'))
  expect(answer).toHaveBeenCalledTimes(1)

  fireEvent.click(view.getByTestId('popover-report'))
  const reason = view.getByRole('textbox')
  fireEvent.keyDown(reason, { key: 'Escape', isComposing: true })
  expect(close).not.toHaveBeenCalled()
  fireEvent.change(reason, { target: { value: '写到一半' } })
  reason.focus()
  fireEvent.keyDown(reason, { key: 'Escape' })
  expect(close).not.toHaveBeenCalled()
  expect(document.activeElement).not.toBe(reason)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(close).toHaveBeenCalledTimes(1)
})

it('走路提示迈出第一步就收起，之后不再出现', () => {
  const view = render(<FirstSteps tile={tile(5, 5)} />)
  expect(view.getByTestId('first-steps').textContent).toMatch(/WASD/)
  view.rerender(<FirstSteps tile={tile(6, 5)} />)
  expect(view.queryByTestId('first-steps')).toBeNull()
  view.rerender(<FirstSteps tile={tile(5, 5)} />)
  expect(view.queryByTestId('first-steps')).toBeNull()
  view.unmount()
  expect(render(<FirstSteps tile={tile(5, 5)} />).queryByTestId('first-steps')).toBeNull()
})

it('浏览器抛的英文错误换成中文，自己写的原因照实显示', () => {
  expect(describeArtFailure(new TypeError('Failed to fetch'))).toMatch(/^网络不通/)
  expect(describeArtFailure(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }))).toMatch(/太慢/)
  expect(describeArtFailure(new Error('地图资源已换版，请重试'))).toBe('地图资源已换版，请重试')
  expect(describeArtFailure(new Error('x is undefined'), '地图绘制失败')).toBe('地图绘制失败')
  expect(describeArtFailure('坏了')).toBe('地图资源加载失败，请重试')
})
