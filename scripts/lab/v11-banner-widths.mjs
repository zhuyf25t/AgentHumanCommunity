// 视觉检查（不需要大模型）：通知栏（搭话邀请、圈横幅、托管提示）在不同宽度、聊天面板开合时不压住玩家卡片和小地图（r26）。
// 用法：node scripts/lab/v11-banner-widths.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v11-banner-widths').init()
const browser = await launchBrowser()
const rect = (page, id) => page.getByTestId(id).first().boundingBox().catch(() => null)
const overlap = (a, b) => Boolean(a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
try {
  const a = await Human.create(browser, `wa${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const b = await Human.create(browser, `wb${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  const [, x, y] = /^\((\d+), (\d+)\)$/.exec(await a.page.getByTestId('minimap-coords').textContent())
  await b.teleportNear({ x: Number(x), y: Number(y) }, 2)
  await sleep(1200)
  await b.acquaint(a.id)
  await a.page.getByTestId('invitation-prompt').first().waitFor({ timeout: 10000 })
  for (const [name, width, height, dock] of [['900-closed', 900, 560, false], ['900-dock', 900, 560, true], ['1280-dock', 1280, 800, true], ['390-mobile', 390, 844, false]]) {
    // 先在当前尺寸开合聊天面板（手机上展开的面板占满全屏，会盖住按钮），再改尺寸。
    const toggle = a.page.getByTestId('chat-toggle')
    if ((await toggle.getAttribute('aria-expanded') === 'true') !== dock) await toggle.click()
    await a.page.setViewportSize({ width, height })
    await sleep(800)
    const [invite, card, minimap] = await Promise.all([rect(a.page, 'invitation-prompt'), rect(a.page, 'player-card'), rect(a.page, 'minimap')])
    const visibleMinimap = minimap && minimap.width > 0 ? minimap : null
    await run.log(name, { overCard: overlap(invite, card), overMinimap: overlap(invite, visibleMinimap), inviteTop: invite?.y })
    await a.page.screenshot({ path: join(run.dir, `${name}.png`) })
  }
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
