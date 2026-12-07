// 视觉检查（不需要大模型）：用户列表上的关系标记——临时好友、我发出的搭话、TA 向我搭话；以及搜索（D-069）。
// 句柄以 aa 开头：列表按句柄排序，这样几个人都在第一页。
// 用法：node scripts/lab/v7-people.mjs   （AHC_BASE 默认 8765）
import { Run, launchBrowser, Human, sleep, BASE } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v7-people').init()
const browser = await launchBrowser()
try {
  const v = await Human.create(browser, `aav${tag}`, { displayName: '青禾', sprite: 'Scholar', bio: '', tags: [] })
  const a = await Human.create(browser, `aaa${tag}`, { displayName: '林晓', sprite: 'Painter', bio: '画速写', tags: [], title: 'NightOwl' })
  const b = await Human.create(browser, `aab${tag}`, { displayName: '阿澈', sprite: 'Runner', bio: '晨跑', tags: [] })
  const c = await Human.create(browser, `aac${tag}`, { displayName: '小满', sprite: 'Musician', bio: '乐队主唱', tags: ['乐队'] })
  const spot = { x: 61, y: 34 }
  for (const h of [v, a, b, c]) await h.teleportNear(spot, 3).catch(() => {})
  await sleep(800)
  await a.acquaint(v.id); await sleep(300); await v.respond(a.id, { kind: 'Acquaint' }, true)
  await v.acquaint(b.id)
  await c.acquaint(v.id)
  await sleep(500)
  await v.page.goto(`${BASE}/people`, { waitUntil: 'domcontentloaded' })
  // 测试台跑多了以后 aa 开头的人很多，本轮四个人不一定都在第一页：用本轮的 tag 搜出来（D-069）。
  await v.page.getByTestId('directory-search').fill(tag)
  await v.page.getByText(`「${tag}」`).waitFor({ timeout: 15000 })
  await v.page.getByTestId('directory-relation').first().waitFor({ timeout: 15000 })
  await sleep(600)
  await v.page.setViewportSize({ width: 1280, height: 800 })
  await v.page.screenshot({ path: join(run.dir, 'people-desktop.png') })
  await v.page.setViewportSize({ width: 390, height: 844 })
  await sleep(400)
  await v.page.screenshot({ path: join(run.dir, 'people-mobile.png') })
  const kinds = await v.page.getByTestId('directory-relation').evaluateAll(els => els.map(e => e.dataset.kind + ':' + e.textContent))
  await run.log('relations', { kinds: kinds.join(' | ') })
  // 搜索：按标签找到小满；再搜一个不存在的词看空状态。
  await v.page.setViewportSize({ width: 1280, height: 800 })
  await v.page.getByTestId('directory-search').fill('乐队')
  await v.page.getByText('「乐队」').waitFor({ timeout: 15000 })
  await sleep(400)
  await v.page.screenshot({ path: join(run.dir, 'people-search.png') })
  const found = await v.page.getByTestId('directory-card').count()
  await v.page.getByTestId('directory-search').fill('没有这个人zz')
  await v.page.getByTestId('directory-empty').waitFor({ timeout: 15000 })
  await v.page.screenshot({ path: join(run.dir, 'people-search-empty.png') })
  await run.log('search', { found })
  // r18：好友名片上的「私聊」直达主页里和 TA 的会话。
  await v.page.getByTestId('directory-search').fill(tag)
  await v.page.getByTestId('directory-chat').first().waitFor({ timeout: 15000 })
  const chats = await v.page.getByTestId('directory-chat').count()
  await v.page.screenshot({ path: join(run.dir, 'people-chat-button.png') })
  await v.page.getByTestId('directory-chat').first().click()
  await v.page.getByTestId('chat-input').waitFor({ timeout: 15000 })
  await sleep(600)
  await v.page.screenshot({ path: join(run.dir, 'people-chat-open.png') })
  await run.log('chat', { buttons: chats, url: v.page.url().replace(/^https?:\/\/[^/]+/, '') })
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
