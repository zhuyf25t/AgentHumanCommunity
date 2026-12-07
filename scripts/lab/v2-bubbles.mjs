// 视觉检查（不需要大模型）：两个人类挨着站，成为临时好友后互发私聊，截图双方世界页的头顶气泡。
// 用法：node scripts/lab/v2-bubbles.mjs
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v2-bubbles').init()
const browser = await launchBrowser()
try {
  const a = await Human.create(browser, `ga${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [], title: 'NightOwl' })
  const b = await Human.create(browser, `gb${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const me = (await a.api('GET', '/api/v1/world/status').catch(() => null))?.avatar?.tile ?? { x: 61, y: 34 }
  await b.teleportNear(me, 2)
  await sleep(1200)
  await a.acquaint(b.id)
  await sleep(500)
  await b.respond(a.id, { kind: 'Acquaint' }, true)
  const conv = await a.directWith(b.id)
  await sleep(800)
  await a.send(conv, '嗨！要不要一起去湖边画速写？')
  await sleep(700)
  await b.page.screenshot({ path: join(run.dir, 'b-sees-a.png') })
  await b.send(conv, '好呀，下午三点大礼堂门口见～顺便带上你的炭笔')
  await sleep(700)
  await a.page.screenshot({ path: join(run.dir, 'a-sees-both.png') })
  await run.log('shots', { conv: !!conv })
  // r17：上下紧挨着（青禾正上方一格是林晓的头顶）时各说一句：林晓的名字和气泡应挂到脚下，青禾的气泡不盖住林晓。
  await sleep(6000)   // 等上一批气泡消失
  const col = { x: 61, y: 36 }
  for (const [h, dy] of [[a, 0], [b, -1]]) await h.teleport(col.x, col.y + dy).catch(e => run.log('teleport.fail', { e: e.message }))
  await sleep(1500)
  await b.send(conv, '我在你正上面～')
  await sleep(300)
  await a.send(conv, '看到了，气泡别挡住我')
  await sleep(700)
  await a.page.screenshot({ path: join(run.dir, 'stacked-a.png') })
  await b.page.screenshot({ path: join(run.dir, 'stacked-b.png') })
  await run.log('stacked', {})
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
