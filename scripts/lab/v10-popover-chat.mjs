// 视觉检查（不需要大模型）：两人成为好友后，在世界里点好友的角色，名片气泡应有「私聊」；
// 点它关闭气泡并在右侧聊天面板打开和 TA 的私聊（r25）。陌生人仍是「搭话」。
// 用法：node scripts/lab/v10-popover-chat.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v10-popover-chat').init()
const browser = await launchBrowser()
try {
  const a = await Human.create(browser, `pa${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const b = await Human.create(browser, `pb${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '图书馆三楼常驻', tags: ['速写'] })
  // 各自页面小地图上的坐标就是自己所在的格子。
  const status = async (h) => {
    const [, x, y] = /^\((\d+), (\d+)\)$/.exec(await h.page.getByTestId('minimap-coords').textContent())
    return { x: Number(x), y: Number(y) }
  }
  // B 的位置以传送接口的回执为准（B 页面上的小地图要等下一帧才更新）。
  const peer = (await b.teleportNear(await status(a), 2)).avatar.tile
  await sleep(1500)
  // 点 B 的角色：镜头以自己为中心，横屏完整容纳 25×15 格。
  const clickPeer = async () => {
    const me = await status(a)
    const box = await a.page.getByTestId('world-canvas').boundingBox()
    const tile = 16 * Math.min(box.width / (25 * 16), box.height / (15 * 16))
    await a.page.mouse.click(box.x + box.width / 2 + (peer.x - me.x) * tile, box.y + box.height / 2 + (peer.y - me.y) * tile)
    const shown = await a.page.getByTestId('player-popover').waitFor({ timeout: 5000 }).then(() => true, () => false)
    if (!shown) {
      await run.log('miss', { me, peer, box, tile, after: await status(a), seen: await a.page.getByTestId('visible-avatar').count() })
      throw new Error('没点中对方的角色')
    }
  }
  await clickPeer()
  await run.log('stranger', { greet: await a.page.getByTestId('popover-greet').count(), chat: await a.page.getByTestId('popover-chat').count() })
  await a.page.keyboard.press('Escape')
  await a.acquaint(b.id); await sleep(500)
  await b.respond(a.id, { kind: 'Acquaint' }, true)
  await sleep(1500)
  await clickPeer()
  await run.log('friend', { greet: await a.page.getByTestId('popover-greet').count(), chat: await a.page.getByTestId('popover-chat').count() })
  await a.page.screenshot({ path: join(run.dir, 'popover-friend.png') })
  await a.page.getByTestId('popover-chat').click()
  await a.page.getByTestId('chat-back').waitFor({ timeout: 5000 })
  await run.log('opened', { popover: await a.page.getByTestId('player-popover').count(), input: await a.page.getByTestId('chat-input').isEnabled() })
  await a.page.screenshot({ path: join(run.dir, 'popover-chat-opened.png') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
