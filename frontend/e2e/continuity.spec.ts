import { expect, test, type Page } from '@playwright/test'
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
test('点远处的门走过去就过门，键盘走进门也一样', doors)
test('从聊天页回来时收回自己留下的旧连接', returning)
test('另一个窗口正在操控时不抢', secondWindow)
