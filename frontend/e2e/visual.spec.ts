import { expect, test, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { contexts, navigate, observe, register, requireValue, type Fixture } from './players'
import { canvas, enter, teleport, tile, visibleTo } from './world'

async function capture(page: Page, name: string, testId?: string) {
  const info = test.info()
  const dir = process.env.AHC_E2E_EVIDENCE_DIR
  const filename = name + '.png'
  const path = dir ? join(resolve(dir), filename) : info.outputPath(filename)
  if (dir) await mkdir(resolve(dir), { recursive: true })
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  if (testId === 'world-canvas') {
    const pixels = await canvas(page).evaluate(node => {
      if (!(node instanceof HTMLCanvasElement)) throw new Error('画布不可读')
      return node.toDataURL('image/png').slice('data:image/png;base64,'.length)
    })
    await writeFile(path, Buffer.from(pixels, 'base64'))
  } else if (testId) {
    await page.getByTestId(testId).screenshot({ path, animations: 'disabled', caret: 'hide' })
  } else {
    await page.screenshot({ path, animations: 'disabled', caret: 'hide', fullPage: true })
  }
  await info.attach(name, { path, contentType: 'image/png' })
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
}

// 使用同一批账号、相同落点，桌面与窄屏仅改变视口。快照用于与旧版画面逐项复核，不自动批准基线。
export async function checkPageScreenshots({ browser, baseURL }: Fixture) {
  test.setTimeout(180_000)
  await contexts(browser, baseURL, 2, async list => {
    const first = requireValue(list[0])
    const second = requireValue(list[1])
    const page = await first.newPage()
    const partner = await second.newPage()
    const screens = [{ width: 1366, height: 768 }, { width: 390, height: 844 }]
    const fixed = new Date()
    for (const viewport of screens) {
      await page.setViewportSize(viewport)
      for (const route of ['login', 'register', 'welcome', 'privacy', 'terms']) {
        await page.goto('/' + route)
        if (route === 'login' || route === 'register') {
          await expect(page.getByTestId('auth-submit')).toBeEnabled()
        } else await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
        await noOverflow(page)
        await capture(page, route + '-' + viewport.width)
      }
    }
    const owner = await register(first)
    await register(second)
    await navigate(partner, '/', 'Pilot')
    await enter(partner)
    await teleport(partner, tile(63, 35))
    const details = await first.newPage()
    await details.clock.setFixedTime(fixed)
    for (const viewport of screens) {
      await details.setViewportSize(viewport)
      for (const [path, selector, name] of [
        ['/home', 'home-page', 'home'], ['/people', 'directory-search', 'directory'],
        ['/me/card', 'card-display-name', 'card'], ['/me/agent', 'agent-status', 'agent']
      ] satisfies [string, string, string][]) {
        await details.goto(path)
        await expect(details.getByTestId(selector)).toBeVisible()
        if (name === 'directory') {
          await details.getByTestId(selector).fill(owner.handle)
          const results = details.getByTestId('directory-card')
          await expect(results).toHaveCount(1)
          await expect(results).toContainText(owner.handle)
          await expect(details.getByText(/等待搜索|正在搜索/)).toHaveCount(0)
        }
        if (name === 'card') await expect(details.getByTestId(selector)).not.toHaveValue('')
        if (name === 'agent') await expect(details.getByTestId('agent-code')).toHaveCount(0)
        if (name === 'home') await expect(details.getByTestId('home-page')).toContainText(/会话|聊天|消息/)
        await noOverflow(details)
        await capture(details, name + '-' + viewport.width)
      }
    }
    await details.close()
    await navigate(page, '/', 'Pilot')
    await expect(page.getByTestId('atlas-picture')).toBeVisible()
    for (const viewport of screens) {
      await page.setViewportSize(viewport)
      await noOverflow(page)
      await capture(page, 'atlas-' + viewport.width)
    }
    await enter(page, true)
    await teleport(page, tile(61, 35))
    await visibleTo(page, partner)
    for (const viewport of [...screens, { width: 2560, height: 1440 }]) {
      await page.setViewportSize(viewport)
      await noOverflow(page)
      const toggle = page.getByTestId('chat-toggle')
      await expect(toggle).toBeInViewport()
      const box = requireValue(await toggle.boundingBox() ?? undefined)
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(36)
      const prefix = 'world-' + viewport.width + 'x' + viewport.height + '-'
      const close = page.getByRole('button', { name: '收起聊天' })
      if (await toggle.getAttribute('aria-expanded') === 'true') await close.click()
      await capture(page, prefix + 'collapsed')
      await capture(page, prefix + 'canvas', 'world-canvas')
      await capture(page, prefix + 'hud', 'player-card')
      await capture(page, prefix + 'actions', 'action-bar')
      await toggle.click()
      await expect(page.getByTestId('chat-dock')).toHaveAttribute('data-expanded', 'true')
      await noOverflow(page)
      await capture(page, prefix + 'expanded')
      await close.click()
    }
    await test.info().attach('请求次数', {
      contentType: 'application/json',
      body: JSON.stringify({ entered: observe(page).count('world/enter'), teleported: observe(page).count('world/teleport') })
    })
  })
}

test('桌面与窄屏各页、画布和浮层', checkPageScreenshots)
