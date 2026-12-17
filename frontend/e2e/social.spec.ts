import { expect, test } from '@playwright/test'
import { setTimeout } from 'node:timers/promises'
import { SaveAsGroupRequestSchema } from '../src/apis/social/objects/apiTypes/groups/SaveAsGroupRequest'
import { acquaint, conversationItem, history, home, relations, send } from './friends'
import { api, status, submit } from './http'
import { current, disconnected, requireValue, waitForRole, withPlayers, type Fixture } from './players'
import { meet, teleport, tile } from './world'

async function direct({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 3, async pages => {
    const a = requireValue(pages[0])
    const b = requireValue(pages[1])
    const outsider = requireValue(pages[2])
    await meet([a, b], 61, 40)
    const conversation = await acquaint(a, b)
    const other = current(b).self.avatar.accountId
    expect([403, 404]).toContain(await status(outsider.context(), { operation: 'GetHistory', input: { conversation } }))
    await home(a, conversation)
    await home(b, conversation)
    await expect(b.getByTestId('chat-input')).toBeEnabled()
    await disconnected(b, async () => {
      await send(a, '雨停了')
      const unread = await api(b.context(), { operation: 'GetInbox' })
      expect(unread.find(row => row.conversation === conversation)?.unread).toBeGreaterThan(0)
    })
    await waitForRole(b, 'Monitor')
    await expect(b.getByTestId('message-body').filter({ hasText: '雨停了' })).toHaveCount(1)
    // 每条消息还会触发读标记和双方的会话、关系同步。遵守真人每秒 5 次的补充速率。
    for (const { page, text } of [
      { page: b, text: '带相机吗' }, { page: a, text: '我带相机' }, { page: b, text: '好啊' },
      { page: a, text: '北门见' }, { page: b, text: '马上到' }
    ]) {
      await setTimeout(1300)
      await send(page, text)
    }
    await setTimeout(1500)
    await submit(a, 'Promote', () => a.getByTestId('promote-start').click())
    await b.getByTestId('home-nav-requests').click()
    const invitation = b.locator('[data-testid="request-row"][data-subject="Promote"]')
    await expect(invitation).toBeVisible()
    await submit(b, 'RespondFriend', () => invitation.getByTestId('request-accept').click())
    for (const viewer of [a, b]) expect((await relations(viewer)).friends[0]?.tier.kind).toBe('Permanent')
    const again = await b.context().newPage()
    await home(again, conversation)
    await expect(again.getByTestId('message-body').filter({ hasText: '雨停了' })).toHaveCount(1)
    await again.getByTestId('home-nav-contacts').click()
    await again.getByTestId('friend-item').getByTestId('contact-menu').click()
    await again.getByRole('button', { name: '清空记录' }).click()
    await submit(again, 'ClearHistory', () => again.getByRole('button', { name: '确认清空' }).click())
    expect((await history(b, conversation)).length).toBe(0)
    expect((await history(a, conversation)).some(m => m.body === '雨停了')).toBe(true)
    await home(a, conversation)
    await send(a, '到了北门')
    const received = await history(b, conversation)
    expect(received.length === 1 && received[0]?.body === '到了北门').toBe(true)
    await api(a.context(), { operation: 'Block', input: { other } })
    expect((await relations(a)).blocked.includes(other)).toBe(true)
    await api(a.context(), { operation: 'Unblock', input: { other } })
    for (const viewer of [a, b]) expect((await relations(viewer)).friends).toHaveLength(0)
  })
}

async function group({ browser, baseURL }: Fixture) {
  test.setTimeout(180_000)
  await withPlayers(browser, baseURL, 4, async pages => {
    const a = requireValue(pages[0])
    const b = requireValue(pages[1])
    const c = requireValue(pages[2])
    const d = requireValue(pages[3])
    await meet(pages, 46, 57)
    await a.getByTestId('circle-draw').click()
    await a.getByTestId('circle-name-input').fill('午后散步')
    await submit(a, 'CreateCircle', () => a.getByTestId('circle-draw-confirm').click())
    const circle = requireValue((await relations(a)).circles[0], '未收到圈')
    for (const invited of [b, c, d]) {
      const prompt = invited.locator('[data-testid="invitation-prompt"][data-subject="ToCircle"]')
      await submit(invited, 'RespondCircle', () => prompt.getByTestId('invitation-accept').click())
    }
    const input = SaveAsGroupRequestSchema.parse({ circle: circle.id, name: '周末散步群' })
    expect([400, 403, 409, 422]).toContain(await status(a.context(), { operation: 'SaveAsGroup', input }))
    if (await a.getByTestId('chat-toggle').getAttribute('aria-expanded') !== 'true') {
      await a.getByTestId('chat-toggle').click()
    }
    await conversationItem(a, circle.conversation).click()
    await send(a, '欢迎大家')
    await expect.poll(async () => (await relations(a)).circles[0]?.phase.kind, {
      timeout: 115_000, intervals: [1000, 2000]
    }).toBe('Settled')
    const group = await api(a.context(), { operation: 'SaveAsGroup', input })
    expect(group.phase.kind).toBe('Voting')
    for (const voter of [b, c]) {
      const result = await api(voter.context(), { operation: 'RespondGroup', input: { group: group.id, accept: true } })
      expect(result.phase.kind).toBe('Voting')
    }
    expect([403, 404, 409]).toContain(await status(b.context(), {
      operation: 'GetHistory', input: { conversation: group.conversation }
    }))
    await api(d.context(), { operation: 'RespondGroup', input: { group: group.id, accept: false } })
    const active = requireValue((await relations(a)).groups.find(g => g.id === group.id))
    expect(active.phase.kind).toBe('Active')
    expect(active.members).toHaveLength(3)
    expect([403, 404]).toContain(await status(d.context(), {
      operation: 'GetHistory', input: { conversation: active.conversation }
    }))
    await teleport(b, tile(60, 57))
    await home(b, active.conversation)
    await send(b, '在北门等大家')
    expect((await history(c, active.conversation)).some(m => m.body === '在北门等大家')).toBe(true)
    await conversationItem(b, circle.conversation).click()
    await expect(b.getByTestId('chat-readonly')).toContainText('圈')
    await expect(b.getByTestId('chat-input')).toHaveCount(0)
  })
}

test('双账号私聊、离线补取和屏蔽', direct)
test('四人从临时圈到永久群', group)
