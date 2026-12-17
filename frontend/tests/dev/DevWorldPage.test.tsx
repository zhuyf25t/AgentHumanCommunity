// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SkinIdSchema } from '@/apis/profile/objects/skins/SkinId'
import { ReleaseIdSchema } from '@/apis/system/objects/ReleaseId'
import { SceneIdSchema } from '@/apis/world/objects/campus/SceneId'
import { ZoneIdSchema } from '@/apis/world/objects/campus/ZoneId'
import { TileSchema } from '@/apis/world/objects/Tile'
import { buildPreviewSample } from '@/dev/DevWorldPage/buildPreviewSample'
import { PreviewSocial } from '@/dev/DevWorldPage/PreviewSocial'
import { usePreviewWalk } from '@/dev/DevWorldPage/usePreviewWalk'
import { canStand, tileIndex } from '@/pages/WorldPage/functions/map/terrain'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'

// The sprite subscriber reads a local static index when first mounted.
// Chat tests exercise the actual conversation UI with no asset server.
vi.mock('@/platform/art/spriteAtlas', () => ({
  readSpriteAtlas: () => null,
  subscribeSpriteAtlas: () => () => undefined
}))

const grid: TerrainGrid = {
  scene: SceneIdSchema.parse('garden'), zoneId: ZoneIdSchema.parse('campus'),
  width: 9, height: 9, tileSizePx: 16, attribution: '示例',
  release: ReleaseIdSchema.parse('rel-' + 'a'.repeat(64)),
  cells: Array.from({ length: 81 }, () => 'Walkable'), portals: new Map()
}
const skins = [SkinIdSchema.parse('default'), SkinIdSchema.parse('gardener')]
const sample = buildPreviewSample(grid, Date.UTC(2026, 3, 14), skins)
const tile = (x: number, y: number) => TileSchema.parse({ x, y })

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('离线世界样例', () => {
  it('按距离、行、列选八个不同的可站格，门和水都不可用', () => {
    const cells = [...grid.cells]
    cells[40] = 'Barrier'
    const altered = { ...grid, cells, portals: new Map([[31, grid.scene]]) }
    const first = buildPreviewSample(altered, 0, skins)
    expect(first).toEqual(buildPreviewSample(altered, 0, skins))
    expect(first.self.tile).toEqual(tile(3, 4))
    const people = [first.self, ...first.others.values()]
    expect(new Set(people.map(p => tileIndex(altered, p.tile))).size).toBe(8)
    for (const person of people) {
      expect(canStand(altered, person.tile)).toBe(true)
      expect(person.scene).toBe(grid.scene)
      expect(first.cards.get(person.accountId)?.accountId).toBe(person.accountId)
    }
    expect(() => buildPreviewSample(grid, 0, [])).toThrow('形象')
    expect(() => buildPreviewSample({ ...grid, height: 1, width: 7 }, 0, skins)).toThrow('可站格')
  })

  it('角色、名片和私聊作者用同一个身份，会话编号独立', () => {
    const friend = sample.relations.friends[0]
    if (!friend) throw new Error('缺少示例好友')
    expect(sample.others.get(friend.other)?.accountId).toBe(friend.other)
    expect(sample.cards.get(friend.other)?.face.displayName).toBe('林晓')
    expect(friend.conversation).not.toEqual(friend.other)
    expect(sample.messages.get(friend.conversation)?.at(-1)?.author)
      .toMatchObject({ kind: 'Player', id: friend.other })
    expect(sample.relations.circles.every(c => c.scene === grid.scene)).toBe(true)
    expect(sample.messages.size).toBe(11)
  })
})

function setupWalk(room = grid, moving = false) {
  vi.useFakeTimers()
  const avatar = [...sample.others.values()].find(p => (p.controller.kind === 'Agent') === moving)
  if (!avatar) throw new Error('缺少示例人物')
  const east = { ...avatar, tile: tile(5, 4) }
  const initial = { ...sample, others: new Map([[east.accountId, east]]) }
  return renderHook(paused => usePreviewWalk(room, initial, paused), { initialProps: false })
}

function advance(ms: number) { act(() => { vi.advanceTimersByTime(ms) }) }
function tap(code = 'KeyD') {
  fireEvent.keyDown(window, { code })
  fireEvent.keyUp(window, { code })
}

describe('本地步行', () => {
  it('走完一格后短暂同格，无后续输入则归位', () => {
    const { result } = setupWalk()
    const visible = result.current.visible
    tap()
    advance(128)
    expect(result.current.center.x).toBeGreaterThan(4.5)
    expect(result.current.self.tile).toEqual(tile(4, 4))
    expect(result.current.visible).toEqual(visible)
    advance(122)
    expect(result.current.self.tile).toEqual(tile(5, 4))
    advance(249)
    expect(result.current.self.tile).toEqual(tile(5, 4))
    advance(1)
    expect(result.current.self.tile).toEqual(tile(4, 4))
  })

  it('持续东行可以穿过旁人，停在下一格', () => {
    const { result } = setupWalk()
    fireEvent.keyDown(window, { code: 'KeyD' })
    advance(260)
    fireEvent.keyUp(window, { code: 'KeyD' })
    advance(500)
    expect(result.current.self.tile).toEqual(tile(6, 4))
  })

  it('同学及时让开可以原地停稳', () => {
    const { result } = setupWalk(grid, true)
    advance(800)
    tap()
    advance(500)
    expect(result.current.others[0]?.tile).toEqual(tile(6, 4))
    expect(result.current.self.tile).toEqual(tile(5, 4))
  })

  it('门口只能转身，编辑、暂停和失焦时不再移动，离开撤下计时器', () => {
    const { result, rerender, unmount } = setupWalk({ ...grid, portals: new Map([[41, grid.scene]]) })
    tap()
    advance(500)
    expect(result.current.self.facing).toBe('E')
    const input = document.createElement('textarea')
    document.body.append(input)
    fireEvent.keyDown(window, { code: 'KeyW' })
    advance(100)
    act(() => input.focus())
    fireEvent.keyDown(input, { code: 'KeyW' })
    advance(600)
    input.remove()
    fireEvent.keyDown(window, { code: 'KeyA' })
    advance(40)
    fireEvent.blur(window)
    advance(500)
    rerender(true)
    tap('KeyW')
    advance(500)
    rerender(false)
    advance(500)
    expect(result.current.self.tile).toEqual(tile(4, 4))
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('本地请示、每个会话的消息和草稿只存在于本次预览', () => {
  const fetch = vi.fn()
  const ws = vi.fn()
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('WebSocket', ws)
  const panel = <PreviewSocial sample={sample} expanded onExpanded={vi.fn()} />
  const { unmount } = render(panel)
  const click = (name: string) => fireEvent.click(screen.getByText(name))
  const back = () => fireEvent.click(screen.getByLabelText('返回会话列表'))
  const input = () => screen.getByLabelText('消息正文')
  click('再等等')
  expect(screen.getByRole('status').textContent).toContain('再等等')
  click('私聊')
  fireEvent.change(input(), { target: { value: '    ' } })
  expect(screen.getByRole('button', { name: '发送' }).hasAttribute('disabled')).toBe(true)
  fireEvent.change(input(), { target: { value: '测试发言' } })
  click('发送')
  expect(screen.getByRole('log').textContent).toContain('测试发言')
  fireEvent.change(input(), { target: { value: '仅私聊草稿' } })
  back()
  click('周三读书会')
  expect(screen.getByRole('log').textContent).not.toContain('测试发言')
  expect(screen.getByRole('log').textContent).toContain('含链接')
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.queryByDisplayValue('仅私聊草稿')).toBeNull()
  back()
  click('私聊')
  expect(screen.getByDisplayValue('仅私聊草稿')).toBeDefined()
  unmount()
  render(panel)
  click('私聊')
  expect(screen.queryByDisplayValue('仅私聊草稿')).toBeNull()
  expect(screen.getByRole('log').textContent).not.toContain('测试发言')
  expect(fetch).not.toHaveBeenCalled()
  expect(ws).not.toHaveBeenCalled()
})
