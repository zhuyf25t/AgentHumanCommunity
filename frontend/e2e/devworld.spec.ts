import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ArtIndexSchema } from '../src/apis/system/objects/apiTypes/ArtIndex'

test('只分发本轮构建的五个公开 Agent 文件', async ({ request }) => {
  const bundle = process.env.AHC_E2E_SKILL_ROOT ?? '../dist/skill'
  for (const file of ['ahc.mjs', 'ahc-mcp.mjs', 'SKILL.md', 'tools.json', 'version.json']) {
    const response = await request.get('/skill/' + file)
    expect(response.status()).toBe(200)
    expect((await response.body()).equals(await readFile(resolve(bundle, file)))).toBe(true)
  }
  expect((await request.get('/skill/build.mjs')).status()).toBe(404)
  expect((await request.post('/skill/ahc.mjs')).status()).toBe(404)
})

test('开发资源只公开同一版投影，不暴露清单、私有地形和源稿', async ({ request }) => {
  const response = await request.get('/__dev-assets/current.json')
  expect(response.status()).toBe(200)
  const { release } = ArtIndexSchema.parse(await response.json())
  const root = '/__dev-assets/' + release
  const map = root + '/scenes/auditorium-outdoor/map.tmj'
  expect((await request.head(map)).status()).toBe(200)
  const text = await (await request.get(map)).text()
  expect(text).toContain('terrain')
  expect(text).not.toMatch(/reference[XY]/)
  expect((await request.post(map)).status()).toBe(405)
  for (const hidden of ['manifest.json', 'campus.json', 'characters/characters.source.json',
    'scenes/auditorium-outdoor/source.osm.json', '%2e%2e%2fmanifest.json']) {
    expect((await request.get(root + '/' + hidden)).status()).toBe(404)
  }
  const stale = release.endsWith('0') ? '1' : '0'
  expect((await request.get(map.replace(release, release.slice(0, -1) + stale))).status()).toBe(410)
})

test('离线预览可以走路、查看、选点和聊天，刷新只恢复虚构样例', async ({ page }) => {
  const unexpected: string[] = []
  function check(url: string) {
    const path = new URL(url).pathname
    if (/^\/(api|ws|assets)(\/|$)/.test(path)) unexpected.push(path)
  }
  page.on('request', request => check(request.url()))
  page.on('websocket', socket => check(socket.url()))
  page.on('pageerror', error => unexpected.push(error.message))
  await page.goto('/dev/world?bigmap&cooldown', { timeout: 60_000 })
  await expect(page.getByTestId('big-map')).toBeVisible({ timeout: 45_000 })
  await expect(page.getByTestId('teleport-confirm')).toHaveCount(0)
  await page.getByTestId('coord-x').fill('14')
  await page.getByTestId('coord-y').fill('19')
  await page.getByRole('button', { name: '定位' }).click()
  await expect(page.getByTestId('selected-label')).toContainText('(14, 19)')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('world-canvas')).toBeVisible()
  await expect(page.getByTestId('cooldown')).toContainText('社交冷却')
  await expect(page.getByTestId('chat-dock')).toHaveAttribute('data-expanded', 'true')
  const coords = page.getByTestId('minimap-coords')
  const initial = await coords.innerText()
  // 示例的“你”站在离地图中心最近的可站格。礼堂区该格西侧是墙，向东一格是空地。
  await page.keyboard.press('ArrowRight')
  await expect(coords).not.toHaveText(initial)
  await page.getByRole('button', { name: '附近', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '玩家名片' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('m')
  await expect(page.getByTestId('big-map')).toBeVisible()
  await page.keyboard.press('Escape')
  const at = await coords.innerText()
  const chat = page.getByTestId('chat-dock')
  await chat.getByText('私聊', { exact: true }).click()
  await page.getByTestId('chat-input').pressSequentially('wasdm')
  await page.getByTestId('chat-input').press('Enter')
  await expect(page.getByRole('log')).toContainText('wasdm')
  await expect(coords).toHaveText(at)
  await expect(page.getByTestId('big-map')).toHaveCount(0)
  await page.reload()
  await page.getByTestId('big-map').waitFor()
  await page.keyboard.press('Escape')
  await chat.getByText('私聊', { exact: true }).click()
  await expect(page.getByRole('log')).not.toContainText('wasdm')
  expect(unexpected).toEqual([])
})

test('窄屏聊天覆盖地图，场景不存在时可以返回默认场景', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 })
  await page.goto('/dev/world?scene=missing', { timeout: 60_000 })
  await expect(page.getByRole('alert')).toContainText('此场景不在', { timeout: 45_000 })
  await page.getByRole('button', { name: '返回默认场景' }).click()
  await expect(page.getByTestId('world-canvas')).toBeVisible()
  await expect(page.getByTestId('minimap')).toBeHidden()
  await page.getByRole('button', { name: '地图', exact: true }).click()
  await page.getByRole('button', { name: '缩小', exact: true }).click()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByTestId('chat-dock').getByRole('button', { name: /聊天/ }).click()
  await expect(page.getByTestId('chat-dock')).toHaveAttribute('data-expanded', 'true')
  await expect(page.getByTestId('chat-dock')).toHaveCSS('width', '375px')
  await page.getByRole('button', { name: '收起聊天' }).click()
  await expect(page.getByTestId('chat-dock')).toHaveAttribute('data-expanded', 'false')
})
