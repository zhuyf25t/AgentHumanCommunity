import { expect, test, type Page } from '@playwright/test'
import type { Tile } from '../src/apis/world/objects/Tile'
import { MoveToRequestSchema } from '../src/apis/world/objects/apiTypes/movement/MoveToRequest'
import { api, status, submit } from './http'
import { contexts, current, disconnected, navigate, observe, pilot, register, requireValue, waitForRole, withPlayers, type Fixture } from './players'
import { canvas, clickTile, enter, meet, point, stepRight, teleport, tile, visibleTo, waitTile } from './world'

async function takeOver(page: Page) {
  await waitForRole(page, 'Occupied')
  await page.getByTestId('take-over').click()
  await waitForRole(page, 'Pilot')
}

const walks = (page: Page) => observe(page).sent.filter(f => f.kind === 'Walk').length

async function control({ browser, baseURL }: Fixture) {
  await contexts(browser, baseURL, 2, async contexts => {
    const a = requireValue(contexts[0])
    const b = requireValue(contexts[1])
    await Promise.all([register(a), register(b)])
    const home = await a.newPage()
    await navigate(home, '/home', 'Monitor')
    expect((await api(a, { operation: 'GetGate' })).presence.worldPages).toBe(0)
    const first = await a.newPage()
    const second = await a.newPage()
    const witness = await b.newPage()
    await navigate(first, '/', 'Pilot')
    await navigate(witness, '/', 'Pilot')
    await enter(first, true)
    await enter(witness)
    await teleport(first, tile(55, 53))
    await teleport(witness, tile(55, 54))
    await visibleTo(witness, first)
    await navigate(second, '/', 'Occupied')
    await takeOver(second)
    await waitForRole(first, 'Occupied')
    await expect(first.getByTestId('occupied-notice')).toBeVisible()
    await waitTile(second, tile(55, 53))
    await first.keyboard.press('ArrowRight')
    await home.keyboard.press('ArrowRight')
    await stepRight(second)
    expect(walks(first) + walks(home)).toBe(0)
    await waitForRole(home, 'Monitor')
    await visibleTo(witness, second)
    await second.getByTestId('open-map').click()
    const before = walks(second)
    await second.getByTestId('coord-x').focus()
    await second.keyboard.press('d')
    await second.keyboard.press('Escape')
    expect(walks(second)).toBe(before)
    await second.keyboard.down('ArrowRight')
    await expect.poll(() => walks(second)).toBeGreaterThan(before)
    await second.evaluate(() => window.dispatchEvent(new Event('blur')))
    await second.keyboard.up('ArrowRight')
    await expect.poll(() => observe(second).sent.at(-1)?.kind).toBe('StopWalk')
  })
}

async function reconnect(page: Page) {
  const state = observe(page)
  const before = state.generation
  const oldLease = pilot(page)
  const count = walks(page)
  await disconnected(page, () => page.keyboard.press('ArrowDown'))
  await waitForRole(page, 'Pilot')
  await expect.poll(() => Boolean(state.status)).toBe(true)
  expect(state.generation).toBeGreaterThan(before)
  expect(oldLease === pilot(page)).toBe(false)
  await waitTile(page, current(page).self.avatar.tile)
  expect(walks(page)).toBe(count)
}

async function move({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const player = requireValue(pages[0])
    const witness = requireValue(pages[1])
    await meet(pages, 58, 33, 4)
    await visibleTo(witness, player)
    // 指着人时是手形，指着空地不是，看得出哪里点得到。
    const cursorAt = async (target: Tile) => {
      const { x, y } = await point(player, target)
      await player.mouse.move(x, y)
      return canvas(player).evaluate(el => getComputedStyle(el).cursor)
    }
    await visibleTo(player, witness)
    await expect.poll(() => cursorAt(current(witness).self.avatar.tile)).toBe('pointer')
    expect(await cursorAt(tile(59, 37))).not.toBe('pointer')
    await stepRight(player)
    await submit(player, 'MoveTo', () => clickTile(player, tile(59, 37)))
    await waitTile(player, tile(59, 37))
    const revision = current(player).revision
    await submit(player, 'MoveTo', () => clickTile(player, tile(65, 37)))
    await expect.poll(() => current(player).revision !== revision, { intervals: [20, 50] }).toBe(true)
    await player.keyboard.press('ArrowUp', { delay: 60 })
    await expect.poll(() => current(player).self.avatar.tile.y).toBe(36)
    expect(current(player).self.avatar.tile.x).toBeLessThan(65)
    const state = observe(player)
    const before = state.count('world/move-to')
    const { x, y } = current(player).self.avatar.tile
    await clickTile(player, tile(x + 11, y))
    // 68,34 是视野内的不可走格；53,42 是一格不透明障碍，挡住正上下两格之间的视线。
    await clickTile(player, tile(68, 34))
    await teleport(player, tile(53, 43))
    await teleport(witness, tile(53, 41))
    await visibleTo(witness, player, false)
    expect(state.count('world/move-to')).toBe(before)
    await reconnect(player)
    await visibleTo(witness, player, false)
    await teleport(witness, tile(56, 43))
    await visibleTo(witness, player)
  })
}

async function viewport({ browser, baseURL }: Fixture) {
  for (const [width, height] of [[1366, 768], [2560, 1440], [390, 844]] satisfies [number, number][]) {
    const touch = width < 500
    await contexts(browser, baseURL, 1, async list => {
      const context = requireValue(list[0])
      await register(context)
      const page = await context.newPage()
      await navigate(page, '/', 'Pilot')
      await enter(page, true)
      await expect(canvas(page)).toBeVisible()
      const toggle = page.getByTestId('chat-toggle')
      const tap = async () => {
        const button = await toggle.getAttribute('aria-expanded') === 'true'
          ? page.getByRole('button', { name: '收起聊天' }) : toggle
        if (touch) await button.tap()
        else await button.click()
      }
      const original = await toggle.getAttribute('aria-expanded')
      await tap()
      await expect(toggle).toHaveAttribute('aria-expanded', original === 'true' ? 'false' : 'true')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await tap()
      if (!touch) {
        const { cols, rows } = await canvas(page).evaluate(el => {
          if (!(el instanceof HTMLCanvasElement)) throw new Error('未找到画布')
          const edge = Number(el.dataset.tileSize) * Number(el.dataset.scale)
          return { cols: el.width / edge, rows: el.height / edge }
        })
        expect(cols).toBeGreaterThanOrEqual(24.99)
        expect(rows).toBeGreaterThanOrEqual(14.99)
      }
      if (touch) await page.getByTestId('open-map').tap()
      else await page.keyboard.press('m')
      const surface = page.getByTestId('big-map-surface')
      await expect(surface).toBeVisible()
      const region = requireValue(await page.getByTestId('big-map-viewport').boundingBox() ?? undefined)
      const x = region.x + region.width * 0.5
      const y = region.y + region.height * 0.5
      const widthOfMap = () => surface.evaluate(el => el.getBoundingClientRect().width)
      const offset = () => surface.evaluate(el => {
        const { left, top } = el.getBoundingClientRect()
        return [left, top]
      })
      const scale = await widthOfMap()
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, -640)
      await expect.poll(widthOfMap).toBeGreaterThan(scale)
      // 手机会先居中到自己，中心可能恰好是人群按钮。按钮有独立点击语义。
      // 从可拖的地图内起步，朝有滚动余量的方向移动，并检查实际位移。
      const drag = await page.getByTestId('big-map-viewport').evaluate(el => {
        const box = el.getBoundingClientRect()
        const maxX = el.scrollWidth - el.clientWidth
        const maxY = el.scrollHeight - el.clientHeight
        if (Math.max(maxX, maxY) < 40) throw new Error('放大后地图没有足够的可滚动区域')
        for (const fx of [0.38, 0.62, 0.5]) for (const fy of [0.43, 0.57, 0.5]) {
          const x = Math.round(box.left + box.width * fx)
          const y = Math.round(box.top + box.height * fy)
          const hit = document.elementFromPoint(x, y)
          if (!hit?.closest('[data-testid="big-map-surface"]') || hit.closest('button')) continue
          return { x, y, dx: el.scrollLeft > maxX / 2 ? 56 : -56, dy: el.scrollTop > maxY / 2 ? 42 : -42 }
        }
        throw new Error('无法在可见地图上找到拖动起点')
      })
      const origin = await offset()
      await page.mouse.move(drag.x, drag.y)
      await page.mouse.down()
      await page.mouse.move(drag.x + drag.dx, drag.y + drag.dy, { steps: 5 })
      await page.mouse.up()
      await expect.poll(async () => {
        const next = await offset()
        return Math.hypot(requireValue(next[0]) - requireValue(origin[0]), requireValue(next[1]) - requireValue(origin[1]))
      }).toBeGreaterThanOrEqual(16)
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('big-map')).toHaveCount(0)
    }, { viewport: { width, height }, hasTouch: touch, isMobile: touch })
  }
}

async function handover({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const first = requireValue(pages[0])
    const second = await first.context().newPage()
    await enter(first)
    await teleport(first, tile(64, 52))
    const old = pilot(first)
    const input = MoveToRequestSchema.parse({ expected: current(first).revision, target: tile(68, 52) })
    await navigate(second, '/', 'Occupied')
    let release: () => void = () => { throw new Error('移动尚未挂起') }
    const pending = new Promise<void>(resolve => { release = resolve })
    let captured = false
    const pattern = '**/api/v1/world/move-to'
    await first.route(pattern, async route => {
      captured = (await route.request().headerValue('x-ahc-pilot')) === old
      await pending
      await route.continue()
    }, { times: 1 })
    try {
      await clickTile(first, input.target)
      await expect.poll(() => captured).toBe(true)
      await takeOver(second)
      await takeOver(first)
      expect(pilot(first) === old).toBe(false)
    } finally {
      release()
      await first.unrouteAll({ behavior: 'wait' })
    }
    // 失去控制时客户端可取消传输。用相同旧租约和原请求再次验证服务端拒绝。
    const rejected = await status(first.context(), { operation: 'MoveTo', input, lease: old })
    expect([403, 409, 423]).toContain(rejected)
    await waitTile(first, tile(64, 52))
    await stepRight(first)
    await second.close()
    await reconnect(first)
    await waitTile(first, tile(65, 52))
    const revision = current(first).revision
    await first.getByTestId('leave-world').click()
    await submit(first, 'LeaveWorld', () => first.getByTestId('confirm-leave').click())
    await expect(first.getByTestId('atlas-picture')).toBeVisible()
    await expect.poll(() => Boolean(observe(first).status)).toBe(false)
    await enter(first, true)
    expect(current(first).revision === revision).toBe(false)
    expect([403, 409, 423]).toContain(await status(first.context(), { operation: 'MoveTo', input, lease: pilot(first) }))
  })
}

test('主页与世界页交接', control)
test('键盘、点选、障碍与视野', move)
test('桌面和触屏的画布交互', viewport)
test('接回原页面后旧请求仍无效', handover)
