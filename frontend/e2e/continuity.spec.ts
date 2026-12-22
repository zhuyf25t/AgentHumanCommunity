import { expect, test, type Page } from '@playwright/test'
import { TileSchema } from '../src/apis/world/objects/Tile'
import { canStand } from '../src/pages/WorldPage/functions/map/terrain'
import { parseTerrainGrid } from '../src/pages/WorldPage/functions/map/tiledMap'
import { submit } from './http'
import { current, navigate, observe, requireValue, waitForRole, withPlayers, type Fixture } from './players'
import { canvas, clickTile, enter, teleport, tile, waitTile } from './world'

const scene = (page: Page) => observe(page).status?.self.avatar.scene

async function visitChat(page: Page) {
  if (!await page.getByTestId('chat-home').isVisible()) await page.getByTestId('chat-toggle').click()
  await page.getByTestId('chat-home').click()
  await waitForRole(page, 'Monitor')
}

async function walking({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const page = requireValue(pages[0])
    await enter(page)
    await teleport(page, tile(58, 33))
    const first = await canvas(page).elementHandle()
    for (const target of [tile(59, 37), tile(58, 34), tile(59, 37)]) {
      const { revision } = current(page)
      await submit(page, 'MoveTo', () => clickTile(page, target))
      await waitTile(page, target)
      expect(current(page).revision === revision).toBe(false)
    }
    // 每次走路都换了位置版本，画布必须一直是同一个元素，否则玩家会看到整屏闪白。
    expect(await canvas(page).evaluate((now, before) => now === before, first)).toBe(true)
  })
}

async function sceneGrid(page: Page) {
  const { release, maps, rules } = requireValue(observe(page).welcome).info
  const map = requireValue(maps.find(m => m.scene === scene(page)))
  const root = '/assets/' + release + '/scenes/' + map.scene
  const response = await page.request.get(root + '/map.tmj')
  const parsed = parseTerrainGrid(await response.text(), release, map, [])
  if (parsed.kind === 'invalid') throw new Error(parsed.reason)
  return { root, grid: parsed.grid, rules }
}

async function inspecting({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const page = requireValue(pages[0])
    await enter(page)
    const { root, grid } = await sceneGrid(page)
    const points = await (await page.request.get(root + '/inspect.json')).json()
    const point = TileSchema.parse(points[0].tile)
    const { x, y } = point
    const stand = [tile(x + 1, y), tile(x - 1, y), tile(x, y + 1), tile(x, y - 1)].find(t => canStand(grid, t))
    await teleport(page, requireValue(stand, '查看点旁没有可站立的格子'))
    const toggle = page.getByTestId('chat-toggle')
    if (await toggle.getAttribute('aria-expanded') === 'true') await toggle.click()
    await clickTile(page, point)
    const detail = page.getByRole('dialog', { name: '查看场景细节' })
    await expect(detail).toBeVisible()
    for (const [width, height] of [[1440, 900], [320, 568], [640, 360]] as const) {
      await page.setViewportSize({ width, height })
      const box = requireValue(await detail.boundingBox() ?? undefined)
      const bar = requireValue(await page.getByTestId('action-bar').boundingBox() ?? undefined)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThan(bar.y)
      await detail.getByRole('button', { name: '关闭' }).click({ trial: true })
    }
    await detail.getByRole('button', { name: '关闭' }).click()
    await expect(detail).toHaveCount(0)
  })
}

async function releasing({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const page = requireValue(pages[0])
    await enter(page)
    // 从当前地图随机挑一段直路，重绘校园后不依赖固定测试坐标。
    // 刚退场的测试角色会在原地停一会儿，总选同一段就会踩到上一轮的人，松手时被正常退回空格。
    const { grid: { width, cells }, rules } = await sceneGrid(page)
    const roads = cells.flatMap((_, i) => [0, 1, 2, 3, 4, 5].every(j => cells[i - j * width] === 'Walkable') ? [i] : [])
    expect(roads.length, '找不到直路').toBeGreaterThan(0)
    const origin = requireValue(roads[Math.floor(Math.random() * roads.length)])
    const start = tile(origin % width, Math.floor(origin / width))
    await teleport(page, start)
    const track = await canvas(page).evaluateHandle(el => {
      const samples: number[] = []
      const watcher = new MutationObserver(() => samples.push(Number(el.getAttribute('data-origin-y'))))
      watcher.observe(el, { attributes: true, attributeFilter: ['data-origin-y'] })
      return { watcher, samples }
    })
    const before = observe(page).sent.length
    const stepMs = 1000 / rules.walkSpeedTilesPerSec
    await page.keyboard.press('ArrowUp', { delay: 1.7 * stepMs })
    const sent = observe(page).sent.slice(before)
    const count = sent.filter(f => f.kind === 'Walk').length
    expect(count).toBeGreaterThanOrEqual(2)
    const end = tile(start.x, start.y - count)
    await waitTile(page, end)
    await expect(canvas(page)).toHaveAttribute('data-self-y', String(end.y + 0.5))
    const ys = await track.evaluate(({ watcher, samples }) => {
      watcher.disconnect()
      return samples
    })
    await track.dispose()
    expect(ys.length).toBeGreaterThan(2)
    expect(ys).toEqual([...ys].sort((a, b) => b - a))
    expect(observe(page).sent.slice(before).map(f => f.kind)).toEqual(Array(count).fill('Walk'))
  })
}

async function doors({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const mouse = requireValue(pages[0])
    const keyboard = requireValue(pages[1])
    await Promise.all(pages.map(page => enter(page)))
    await teleport(mouse, tile(61, 29), false)
    await clickTile(mouse, tile(61, 24))
    await expect.poll(() => scene(mouse)).toBe('foyer')
    await expect(canvas(mouse)).toBeVisible()
    expect(observe(mouse).count('world/portal')).toBe(1)
    await teleport(keyboard, tile(61, 25))
    await keyboard.keyboard.press('ArrowUp', { delay: 60 })
    await expect.poll(() => scene(keyboard)).toBe('foyer')
    expect(observe(keyboard).count('world/portal')).toBe(1)
    expect(observe(keyboard).sent.filter(frame => frame.kind === 'Walk')).toHaveLength(0)
  })
}

async function returning({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const page = requireValue(pages[0])
    // 模拟服务端收不到旧世界页的关闭消息：离开后旧连接仍然在线，占着操控权。
    await page.addInitScript(() => {
      const close = WebSocket.prototype.close
      WebSocket.prototype.close = function (...args) {
        const url = new URL(this.url)
        if (url.pathname !== '/ws' || url.search) close.apply(this, args)
      }
    })
    await navigate(page, '/', 'Pilot')
    await enter(page)
    for (let round = 0; round < 2; round++) {
      await visitChat(page)
      await page.getByTestId('home-enter-world').click()
      await waitForRole(page, 'Pilot')
      await expect(page.getByTestId('occupied-notice')).toHaveCount(0)
      await expect(canvas(page)).toBeVisible()
      expect(observe(page).sent.map(frame => frame.kind)).toContain('TakeOver')
    }
  })
}

async function secondWindow({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const first = requireValue(pages[0])
    await enter(first)
    await visitChat(first)
    const second = await first.context().newPage()
    await navigate(second, '/', 'Pilot')
    await first.getByTestId('home-enter-world').click()
    await waitForRole(first, 'Occupied')
    await expect(first.getByTestId('occupied-notice')).toBeVisible()
    expect(observe(first).sent).toHaveLength(0)
    await waitForRole(second, 'Pilot')
  })
}

test('连续点地走路时画布不重建', walking)
test('场景说明避开底部操作栏，横竖屏都可关闭', inspecting)
test('长按方向键后松开，镜头不倒退且落点与服务端一致', releasing)
test('点远处的门走过去就过门，键盘走进门也一样', doors)
test('从聊天页回来时收回自己留下的旧连接', returning)
test('另一个窗口正在操控时不抢', secondWindow)
