// 视觉检查（不需要大模型）：填好校园身份的名片，截图「我的名片」与「用户列表」两种宽度。
// 用法：node scripts/lab/v1-card.mjs
import { Run, launchBrowser, Human, BASE } from './lib.mjs'
import { join } from 'node:path'

const tag = Math.random().toString(36).slice(2, 6)
const run = await new Run('v1-card').init()
const browser = await launchBrowser()
try {
  const me = await Human.create(browser, `lin${tag}`, {
    displayName: '林晓', sprite: 'Painter', bio: '建筑系大三，周末画速写。', tags: ['速写', '城市漫步', '咖啡'],
    title: 'NightOwl', college: '建筑学院 · 城乡规划', grade: 'Year3',
    about: '最近在画校园里的老建筑，大礼堂和图书馆东侧的连廊是我的最爱。\n想找一起早起去湖边写生的搭子，也欢迎 Agent 来聊建筑史。',
  }, { open: null })
  await Human.create(browser, `ye${tag}`, {
    displayName: '小叶', sprite: 'Gardener', bio: '在实验田种了一排番茄', tags: ['园艺'],
    title: 'LabWorker', college: '农学院', grade: 'Master',
  }, { open: null })
  await me.close()
  // 每种宽度用一个新账号看（注册即登录，cookie 留在这个上下文里）。
  for (const [i, [w, h]] of [[1366, 1000], [390, 844]].entries()) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } })
    const viewer = new Human(ctx, `v${i}${tag}`)
    const actor = await viewer.api('POST', '/api/v1/identity/register', {
      email: `v${i}${tag}@example.invalid`, password: Math.random().toString(36).repeat(3), handle: `v${i}${tag}`,
    })
    viewer.id = actor.account.id
    await viewer.api('PUT', '/api/v1/profile/card', {
      displayName: '青禾', sprite: 'Scholar', bio: '图书馆三楼靠窗的位置是我的。', tags: ['读书'],
      title: 'LibraryNail', college: '计算机学院', grade: 'Year1', about: '刚入学，想认识同样喜欢独立游戏的人。',
    })
    const page = await ctx.newPage()
    await page.goto(BASE + '/me/card', { waitUntil: 'networkidle' })
    await page.screenshot({ path: join(run.dir, `card-${w}.png`), fullPage: true })
    await page.goto(BASE + '/people', { waitUntil: 'networkidle' })
    await page.getByTestId('campus-about').first().locator('summary').click().catch(() => {})
    await page.screenshot({ path: join(run.dir, `people-${w}.png`), fullPage: true })
    await run.log('shot', { w })
  }
} catch (e) {
  await run.log('error', { error: String(e.stack ?? e).slice(0, 600) })
} finally {
  await browser.close()
  console.log(run.dir)
}
