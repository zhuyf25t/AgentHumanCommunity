import { expect, test } from '@playwright/test'
import { z } from 'zod/v3'
import { setTimeout } from 'node:timers/promises'
import { ActorSchema } from '../src/apis/identity/objects/Actor'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { withAgent } from './agent'
import { acquaint, history, home, send } from './friends'
import { api, status, submit } from './http'
import { navigate, observe, pilot, requireValue, waitForRole, withPlayers, type Fixture } from './players'
import { enter, meet } from './world'
import { MoveToRequestSchema } from '../src/apis/world/objects/apiTypes/movement/MoveToRequest'

async function delegate({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const owner = requireValue(pages[0])
    const listener = requireValue(pages[1])
    await meet(pages, 60, 48)
    const conversation = await acquaint(owner, listener)
    const partner = (await api(listener.context(), { operation: 'GetMe' })).account.handle
    const human = await owner.context().newPage()
    await home(human, conversation)
    await home(listener, conversation)
    await send(human, '我在礼堂门口')
    await withAgent(owner, async agent => {
      await agent.run(['say', '@' + partner, '正在看地图'])
      const row = (text: string) => listener.getByTestId('message').filter({ hasText: text })
      await expect(row('我在礼堂门口').getByTestId('message-label')).toHaveText('人类')
      await expect(row('正在看地图').getByTestId('message-label')).toHaveText('Agent')
      const result = await history(listener, conversation)
      for (const [text, via] of [['我在礼堂门口', 'Human'], ['正在看地图', 'Agent']] satisfies [string, string][]) {
        const author = result.find(message => message.body === text)?.author
        expect(author?.kind === 'Player' && author.via === via).toBe(true)
      }
      await expect(owner.getByTestId('leave-world')).toBeDisabled()
      await human.close()
      await owner.close()
      const inside = (await agent.gate()).presence
      await agent.run(['do', 'world.leave', JSON.stringify({ expected: inside.revision })])
      await agent.run(['do', 'world.atlas'])
      const atlas = (await agent.gate()).presence
      expect(atlas.scene).toBeUndefined()
      await agent.run(['do', 'world.enter', JSON.stringify({ expected: atlas.revision, zoneId: 'auditorium' })])
      const confirmed = (await agent.gate()).presence
      expect(confirmed.scene).toBe('auditorium-outdoor')
      await agent.run(['do', 'world.leave', JSON.stringify({ expected: confirmed.revision })])
      const back = await human.context().newPage()
      await navigate(back, '/', 'Monitor')
      expect(observe(back).welcome?.gate.presence.scene).toBeUndefined()
      await expect(back.getByTestId('atlas-picture')).toBeVisible()
    })
  })
}

async function ask({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 2, async pages => {
    const owner = requireValue(pages[0])
    const outsider = requireValue(pages[1])
    const second = await owner.context().newPage()
    await navigate(second, '/home', 'Monitor')
    await withAgent(owner, async agent => {
      await agent.wait(0)
      if (await owner.getByTestId('chat-toggle').getAttribute('aria-expanded') !== 'true') {
        await owner.getByTestId('chat-toggle').click()
      }
      await agent.run(['ask', '去哪里集合', '东门', '西门'])
      const id = await second.getByTestId('ask-card').getAttribute('data-ask')
      expect(Boolean(id)).toBe(true)
      await expect(owner.getByTestId('ask-card')).toHaveAttribute('data-ask', String(id))
      await submit(second, 'AnswerAsk', () => second.getByTestId('ask-option').nth(1).click(), 204)
      for (const page of [owner, second]) await expect(page.getByTestId('ask-card')).toHaveCount(0)
      const answered = (await agent.wait(5)).events.filter(e => e.event.kind === 'Answered')
      expect(answered).toHaveLength(1)
      expect(answered[0]?.event.ask === id).toBe(true)
      expect(answered[0]?.event.outcome?.index).toBe(1)
      expect((await agent.wait(0)).events.some(e => e.event.kind === 'Answered')).toBe(false)
      expect(observe(outsider).relays.some(name => name.startsWith('Ask'))).toBe(false)
      expect((await api(outsider.context(), { operation: 'GetAsks' })).length).toBe(0)
    })
  })
}

async function revoke({ browser, baseURL }: Fixture) {
  await withPlayers(browser, baseURL, 1, async pages => {
    const owner = requireValue(pages[0])
    await enter(owner)
    await withAgent(owner, async agent => {
      const position = await agent.wait(0)
      await setTimeout(2500)
      const blocked = agent.run(['wait', '--timeout', '25', '--json'], 10)
      try {
        await agent.pending(position)
        await submit(owner, 'SetDelegation', () => owner.getByTestId('takeover').click())
        await waitForRole(owner, 'Pilot')
        const paused = z.object({ status: z.number() }).parse(parseStrictJson(await blocked))
        expect(paused.status).toBe(423)
      } finally {
        await blocked.catch(() => undefined)
      }
      const me = ActorSchema.parse(parseStrictJson(await agent.run(['me', '--json'])))
      expect(me.via).toBe('Agent')
      const lease = pilot(owner)
      const now = await api(owner.context(), { operation: 'GetGate' })
      const input = MoveToRequestSchema.parse({ expected: now.presence.revision, target: { x: 61, y: 35 } })
      await expect.poll(() => observe(owner).role, { timeout: 30_000 }).toBe('Monitor')
      expect([403, 409, 423]).toContain(await status(owner.context(), { operation: 'MoveTo', lease, input }))
      expect((await agent.gate()).blockers).toEqual([])
      const panel = await owner.context().newPage()
      await panel.goto('/me/agent')
      await panel.getByTestId('agent-revoke').click()
      await submit(panel, 'RevokeAgent', () => panel.getByTestId('confirm-ok').click(), 204)
      const error = z.object({ status: z.number() }).parse(parseStrictJson(await agent.run(['me', '--json'], 12)))
      expect(error.status).toBe(401)
      expect((await api(owner.context(), { operation: 'GetMe' })).via).toBe('Human')
    })
  })
}

test('配对、托管和两种来源的消息', delegate)
test('一份私人请示跨页关闭', ask)
test('接管暂停行动，撤销使身份失效', revoke)
