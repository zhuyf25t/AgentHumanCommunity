import { expect, test, type Page } from '@playwright/test'
import { ClientFrameSchema } from '../src/apis/realtime/objects/apiTypes/ClientFrame'
import { ServerFrameSchema, type ServerFrame } from '../src/apis/realtime/objects/apiTypes/ServerFrame'
import type { WalkInput } from '../src/apis/world/objects/movement/WalkInput'
import type { WorldRevision } from '../src/apis/world/objects/WorldRevision'
import { parseStrictJson } from '../src/platform/http/parseStrictJson'
import { observe, requireValue } from './players'
import { canvas } from './world'

export function p95(values: readonly number[]) {
  expect(values.length).toBeGreaterThan(0)
  expect(values.every(n => Number.isFinite(n) && n >= 0), '采样时钟无效').toBe(true)
  return requireValue([...values].sort((a,b) => a - b)[Math.ceil(values.length * 0.95) - 1])
}

export async function report(name: string, summary: Record<string, number>, samples: readonly unknown[]) {
  console.log(name, summary)
  await test.info().attach(name, { body: JSON.stringify({ summary, samples }), contentType: 'application/json' })
}

type Send = { input: WalkInput; revision: WorldRevision; at: number; socket: string }
type Update = { frame: Extract<ServerFrame, {kind: 'Status'}>; at: number; socket: string }

// 同一页面的 Chromium 网络事件与 NavigationStart 使用同一单调时钟。
// 被动监听真实网络，不替换 WebSocket、fetch、时钟或服务器回包。
export async function measure(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Performance.enable')
  const { metrics } = await cdp.send('Performance.getMetrics')
  const navigation = requireValue(metrics.find(m => m.name === 'NavigationStart')).value
  const clock = (timestamp: number) => 1000 * (timestamp - navigation)
  const sent: Send[] = []
  const received: Update[] = []
  const tickets: number[] = []
  const state = observe(page)
  const { generation, term } = state
  let invalid = 0
  const sameTurn = () => generation === state.generation && term === state.term && state.role === 'Pilot'
  cdp.on('Network.webSocketFrameSent', ({ response, timestamp, requestId }) => {
    if (response.opcode !== 1 || !sameTurn()) return
    try {
      const frame = ClientFrameSchema.safeParse(parseStrictJson(response.payloadData))
      if (frame.success && frame.data.kind === 'Walk') {
        const { input, revision } = frame.data
        sent.push({ input, revision, at: clock(timestamp), socket: requestId })
      }
    } catch { invalid++ }
  })
  cdp.on('Network.webSocketFrameReceived', ({ response, timestamp, requestId }) => {
    if (response.opcode !== 1 || !sameTurn()) return
    try {
      const frame = ServerFrameSchema.safeParse(parseStrictJson(response.payloadData))
      if (frame.success && frame.data.kind === 'Status') {
        received.push({ frame: frame.data, at: clock(timestamp), socket: requestId })
      }
    } catch { invalid++ }
  })
  cdp.on('Network.responseReceived', ({ response, timestamp }) => {
    if (response.status === 200 && new URL(response.url).pathname === '/api/v1/world/move-to') {
      tickets.push(clock(timestamp))
    }
  })

  const marks = await canvas(page).evaluateHandle(node => {
    if (!(node instanceof HTMLCanvasElement)) throw new Error('缺少世界画布')
    type Key = { at: number; x: number; first?: number }
    type Click = { at: number; x?: number; y?: number; first?: number }
    const keys: Key[] = []
    const clicks: Click[] = []
    const active = () => document.querySelector('canvas[data-testid="world-canvas"]')
    const down = (e: KeyboardEvent) => {
      if (!e.repeat && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        keys.push({ at: performance.now(), x: Number(active()?.getAttribute('data-self-x')) })
      }
    }
    const click = (e: MouseEvent) => {
      if (e.target === active()) clicks.push({ at: performance.now() })
    }
    const watcher = new MutationObserver(() => {
      const node = active()
      if (!(node instanceof HTMLCanvasElement)) return
      const key = keys.at(-1)
      const target = clicks.at(-1)
      if (key && key.first === undefined && Math.abs(Number(node.dataset.selfX) - key.x) > 0.001) {
        key.first = performance.now()
      }
      if (target && target.first === undefined && Number(node.dataset.targetAt) >= target.at) {
        target.first = Number(node.dataset.targetAt)
        target.x = Number(node.dataset.targetX)
        target.y = Number(node.dataset.targetY)
      }
    })
    watcher.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-self-x', 'data-target-at'] })
    window.addEventListener('keydown', down, true)
    window.addEventListener('click', click, true)
    return {
      keys, clicks,
      stop() {
        watcher.disconnect()
        window.removeEventListener('keydown', down, true)
        window.removeEventListener('click', click, true)
      }
    }
  })
  return {
    sent, received, tickets,
    keys: () => marks.evaluate(object => object.keys),
    clicks: () => marks.evaluate(object => object.clicks),
    async close() {
      await marks.evaluate(object => object.stop())
      await marks.dispose()
      await cdp.detach()
      expect(invalid).toBe(0)
      expect(sameTurn(), '样本期间连接或控制轮次改变').toBe(true)
    }
  }
}
