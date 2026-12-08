// 视觉检查（不需要大模型）：好友菜单「清空聊天记录」只清自己这边（主人反馈 2026-12-08）。
// 用法：node scripts/lab/v15-clear-history.mjs   （AHC_BASE 指向 Vite 5173 或局域网包）
import { Run, launchBrowser, Human, sleep } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v15-clear-history').init()
const browser = await launchBrowser()
const bodies = page => page.getByTestId('message-body').allTextContents()
try {
  const a = await Human.create(browser, `ha${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const b = await Human.create(browser, `hb${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '', tags: [] })
  // A 在世界里搭话，然后回主页看通讯录。
  const [, x, y] = /^\((\d+), (\d+)\)$/.exec(await a.page.getByTestId('minimap-coords').textContent())
  await b.teleportNear({ x: Number(x), y: Number(y) }, 2)
  await sleep(1000)
  await a.acquaint(b.id); await sleep(500)
  await b.respond(a.id, { kind: 'Acquaint' }, true)
  const chat = await a.directWith(b.id)
  await a.send(chat, '清空前：A 说的')
  await b.send(chat, '清空前：B 说的')

  const page = a.page
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, '/home')
  await page.getByTestId('home-nav-contacts').click()
  const row = page.getByTestId('friend-row').first()
  await row.getByTestId('friend-open').click()
  await page.getByTestId('message-body').first().waitFor({ timeout: 10000 })
  await run.log('before', { a: await bodies(page) })

  await row.getByTestId('friend-menu').click()
  await row.getByTestId('friend-clear').click()
  await page.screenshot({ path: join(run.dir, 'confirm.png') })
  await row.getByTestId('confirm-ok').click()
  await sleep(1000)
  await run.log('after', {
    a: await bodies(page),
    aServer: (await a.history(chat)).map(m => m.body),
    bServer: (await b.history(chat)).map(m => m.body),
    aInbox: (await a.inbox()).some(e => e.conversation === chat),
  })
  await page.screenshot({ path: join(run.dir, 'after.png') })

  await b.send(chat, '清空后：B 又说了一句')
  await sleep(1500)
  await run.log('new', { a: await bodies(page), aInbox: (await a.inbox()).find(e => e.conversation === chat)?.unread ?? null })
  await page.screenshot({ path: join(run.dir, 'new.png') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 800) })
} finally {
  await browser.close()
  console.log(run.dir)
}
