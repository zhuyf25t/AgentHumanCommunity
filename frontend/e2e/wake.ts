import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { z } from 'zod/v3'
import { ReadRequestSchema } from '../src/apis/chat/objects/apiTypes/ReadRequest'
import { SendRequestSchema } from '../src/apis/chat/objects/apiTypes/SendRequest'
import { CircleCreateRequestSchema } from '../src/apis/social/objects/apiTypes/circles/CircleCreateRequest'
import { AcquaintRequestSchema } from '../src/apis/social/objects/apiTypes/friends/AcquaintRequest'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { digest, withAgent, type AgentTool } from './agent'
import { api } from './http'
import { p95, report } from './measurement'
import { current, requireValue, withPlayers, type Fixture } from './players'
import { enter, teleport, tile, visibleTo } from './world'

type Reply = Awaited<ReturnType<AgentTool['poll']>>

function read(reply: Reply) {
  expect(reply.status).toBe(200)
  return parseStrictJson(new TextDecoder('utf-8', { fatal: true }).decode(reply.bytes))
}

const scene = z.object({
  view: z.object({
    nearby: z.array(z.unknown()).length(5),
    circles: z.array(z.unknown()).length(2),
    chats: z.array(z.object({
      unread: z.literal(1),
      lines: z.array(z.object({ text: z.literal('你好') })).length(1)
    })).length(3)
  })
})

async function measureBytes(agent: AgentTool, owner: Page, peers: readonly Page[]) {
  const me = current(owner).self.avatar.accountId
  const recipients = []
  for (const [i, peer] of peers.entries()) {
    await teleport(peer, tile(46 + i, 23))
    const from = current(peer).self.avatar.accountId
    if (i < 3) {
      await api(peer.context(), {
        operation: 'Acquaint', input: AcquaintRequestSchema.parse({ to: me, key: randomUUID() })
      })
      const relations = await api(owner.context(), {
        operation: 'RespondFriend', input: { from, subject: { kind: 'Acquaint' }, accept: true }
      })
      const { conversation } = requireValue(relations.friends.find(f => f.other === from))
      recipients.push({ peer, conversation })
    } else {
      await api(peer.context(), {
        operation: 'CreateCircle',
        input: CircleCreateRequestSchema.parse({ name: '散步' + i, key: randomUUID() })
      })
    }
  }
  for (const row of await api(owner.context(), { operation: 'GetInbox' })) {
    if (row.last && row.unread) {
      const input = ReadRequestSchema.parse({ conversation: row.conversation, upTo: row.last.seq })
      await api(owner.context(), { operation: 'MarkRead', input })
    }
  }
  for (const { peer, conversation } of recipients) {
    await api(peer.context(), {
      operation: 'Send', input: SendRequestSchema.parse({ conversation, body: '你好', key: randomUUID() })
    })
  }
  const position = await agent.wait(0)
  const result = await agent.poll(position, 0)
  const raw = read(result)
  expect(scene.safeParse(raw).success, '需五名邻居、两个圈、三会话各一条未读').toBe(true)
  return result.bytes.byteLength
}

async function sampleWait(agent: AgentTool, owner: Page, peers: readonly Page[]) {
  const handles = await Promise.all(peers.map(async p => (await api(p.context(), { operation: 'GetMe' })).account.handle))
  const latencies: number[] = []
  let cursor = await agent.wait(0)
  let nextRound = performance.now() + 3500
  const previous = new Map<number, number>()
  for (let i = 0; i < 50; i++) {
    const index = i % peers.length
    const visitor = requireValue(peers[index])
    // 每轮一次挂起和一次并发确认。轮换五人，给技能费用与视野防抖留足恢复时间。
    const earliest = Math.max(nextRound, (previous.get(index) ?? -15_000) + 13_000)
    if (performance.now() < earliest) await setTimeout(earliest - performance.now())
    const started = Date.now()
    const startMono = performance.now()
    nextRound = startMono + 2800
    const pending = agent.poll(cursor, 20)
    await agent.pending(cursor)
    await teleport(visitor, tile(49, 24))
    previous.set(index, performance.now())
    const reply = await pending
    const elapsed = performance.now() - startMono
    if (Math.abs(Date.now() - started - elapsed) > 100) throw new Error('系统时钟在第 ' + (i + 1) + ' 轮跳变')
    const result = digest.parse(read(reply))
    expect(result.gap).toBe(false)
    const events = result.events.filter(e => e.event.kind === 'Approached' && e.event.handle === handles[index])
    expect(events.length, '进入视野第 ' + (i + 1) + ' 轮').toBe(1)
    const at = Date.parse(requireValue(events[0]).at)
    expect(at).toBeGreaterThanOrEqual(started)
    latencies.push(reply.received - at)
    // 立即离开仍在同一人的 10 秒防抖内，使用真实名单核实离场。
    await teleport(visitor, tile(18 + index, 24))
    await visibleTo(owner, visitor, false)
    cursor = result
  }
  return latencies
}

export async function waitLatency({ browser, baseURL }: Fixture) {
  test.setTimeout(900_000)
  await withPlayers(browser, baseURL, 6, async pages => {
    const owner = requireValue(pages[0])
    const peers = pages.slice(1)
    await Promise.all(pages.map(page => enter(page)))
    await teleport(owner, tile(48, 24))
    await Promise.all(peers.map((peer, i) => teleport(peer, tile(18 + i, 24))))
    await withAgent(owner, async agent => {
      const latencies = await sampleWait(agent, owner, peers)
      expect(latencies).toHaveLength(50)
      const milliseconds = p95(latencies)
      const bytes = await measureBytes(agent, owner, peers)
      await report('视野唤醒（毫秒）', { samples: latencies.length, p95: milliseconds, bytes }, latencies)
      expect(milliseconds).toBeLessThanOrEqual(300)
      expect(bytes).toBeLessThanOrEqual(4096)
    })
  })
}
