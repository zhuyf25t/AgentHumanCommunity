import { expect, type Page } from '@playwright/test'
import { TileSchema, type Tile } from '../src/apis/world/objects/Tile'
import { EnterWorldRequestSchema } from '../src/apis/world/objects/apiTypes/campus/EnterWorldRequest'
import { TeleportRequestSchema } from '../src/apis/world/objects/apiTypes/movement/TeleportRequest'
import { api, submit } from './http'
import { current, observe, pilot, requireValue } from './players'

export const tile = (x: number, y: number) => TileSchema.parse({ x, y })
export const canvas = (page: Page) => page.getByTestId('world-canvas')

export async function enter(page: Page, throughUI = false) {
  const atlas = await api(page.context(), { operation: 'GetAtlas' })
  const zone = requireValue(atlas.zones.find(zone => zone.zoneId === 'auditorium' && zone.isOpen), '大礼堂区未开放')
  if (throughUI) {
    await page.getByTestId('atlas-zone-auditorium').click()
    await submit(page, 'EnterWorld', () => page.getByTestId('atlas-confirm').click())
  } else {
    await api(page.context(), {
      operation: 'EnterWorld', lease: pilot(page),
      input: EnterWorldRequestSchema.parse({ expected: atlas.revision, zoneId: zone.zoneId })
    })
  }
  await expect.poll(() => observe(page).status?.self.avatar.scene).toBe('auditorium-outdoor')
  expect(current(page).revision === atlas.revision).toBe(false)
  await expect(canvas(page)).toBeVisible()
}

export async function waitTile(page: Page, target: Tile) {
  await expect.poll(() => observe(page).status?.self.avatar.tile, { intervals: [40, 70, 100] }).toEqual(target)
  await expect(canvas(page)).toHaveAttribute('data-tile-x', String(target.x))
  await expect(canvas(page)).toHaveAttribute('data-tile-y', String(target.y))
}

export async function teleport(page: Page, target: Tile, exact = true) {
  const expected = current(page).revision
  const settled = await api(page.context(), {
    operation: 'Teleport', lease: pilot(page),
    input: TeleportRequestSchema.parse({ expected, target })
  })
  if (exact) expect(settled.avatar.tile, '测试位置已占用').toEqual(target)
  await expect.poll(() => observe(page).status?.revision !== expected && Boolean(observe(page).status)).toBe(true)
  await waitTile(page, settled.avatar.tile)
}

export async function meet(pages: readonly Page[], x: number, y: number, spacing = 1) {
  await Promise.all(pages.map(page => enter(page)))
  // 社交场景允许服务端避开尚处于断线宽限期的旧玩家，仍需在彼此互动半径内。
  await Promise.all(pages.map((page, index) => teleport(page, tile(x + index * spacing, y), spacing !== 1)))
  if (spacing === 1) {
    const host = requireValue(pages[0])
    const start = current(host).self.avatar.tile
    const radius = requireValue(observe(host).welcome).info.rules.interactRadius
    for (const page of pages.slice(1)) {
      const pos = current(page).self.avatar.tile
      expect(Math.hypot(start.x - pos.x, start.y - pos.y)).toBeLessThanOrEqual(radius)
    }
  }
}

export async function visibleTo(observer: Page, subject: Page, visible = true) {
  const id = current(subject).self.avatar.accountId
  await expect.poll(() => {
    const { roster, status } = observe(observer)
    if (!roster || roster.revision !== status?.revision) return undefined
    return roster.avatars.filter(avatar => avatar.accountId === id).length
  }).toBe(visible ? 1 : 0)
}

export async function point(page: Page, target: Tile) {
  const result = await canvas(page).evaluate((element, target) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error('未找到地图画布')
    const { tileSize, originX, originY, scale, dpr } = element.dataset
    const rect = element.getBoundingClientRect()
    const x = ((target.x + 0.5) * Number(tileSize) - Number(originX)) * Number(scale) / Number(dpr)
    const y = ((target.y + 0.5) * Number(tileSize) - Number(originY)) * Number(scale) / Number(dpr)
    return { x: x + rect.left, y: y + rect.top, inside: x > 0 && y > 0 && x < rect.width && y < rect.height }
  }, target)
  expect(result.inside, '目标格不在地图画布内').toBe(true)
  return result
}

export async function clickTile(page: Page, target: Tile) {
  const { x, y } = await point(page, target)
  await page.mouse.click(x, y)
}

// 短按一下恰好走一格。机器忙时松键会晚到，那一下成了长按，可能多走，也可能因积压而急停，
// 不能拿来核对一格。等角色停稳后再按一次，直到按出真正的短按。
export async function stepRight(page: Page) {
  const stepMs = 1000 / requireValue(observe(page).welcome).info.rules.walkSpeedTilesPerSec
  for (let attempt = 0; attempt < 5; attempt++) {
    const { x, y } = current(page).self.avatar.tile
    const before = observe(page).sent.length
    if (await tapRight(page) < stepMs) {
      await waitTile(page, tile(x + 1, y))
      expect(observe(page).sent.slice(before).filter(f => f.kind === 'Walk')).toHaveLength(1)
      return
    }
    await page.waitForTimeout(6 * stepMs)
    await waitTile(page, current(page).self.avatar.tile)
  }
  throw new Error('机器太忙，按不出一次短按')
}

async function tapRight(page: Page): Promise<number> {
  await page.evaluate(() => {
    let from = 0
    window.addEventListener('keydown', event => { from = event.timeStamp }, { once: true, capture: true })
    window.addEventListener('keyup', event => {
      document.documentElement.dataset.held = String(event.timeStamp - from)
    }, { once: true, capture: true })
  })
  await page.keyboard.press('ArrowRight', { delay: 60 })
  return Number(await page.locator('html').getAttribute('data-held'))
}
