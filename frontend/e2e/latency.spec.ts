import { expect, test, type Page } from '@playwright/test'
import { MoveTicketSchema } from '../src/apis/world/objects/apiTypes/movement/MoveTicket'
import { submit } from './http'
import { measure, p95, report } from './measurement'
import { current, requireValue, withPlayers, type Fixture } from './players'
import { clickTile, enter, teleport, tile, waitTile } from './world'
import { waitLatency } from './wake'

type WalkRow = { player: number; sample: number; scheduled: number; send: number; first: number; confirmed: number; landed: boolean }
const countPerPlayer = 128

async function lane(page: Page, player: number) {
  const probe = await measure(page)
  const start = current(page)
  const { x, y } = start.self.avatar.tile
  const rows: WalkRow[] = []
  const missing: string[] = []
  try {
    // 十个页面各自调度 DOM 键盘事件，测试驱动与浏览器之间的进程通信不参与按键间隔。
    const planned = await page.evaluate(async ({ number, count }) => {
      const period = 60_000 / count
      const started = performance.now() + number * period / 10
      let earliest = started
      const offsets: number[] = []
      const sleepUntil = async (at: number) => {
        while (performance.now() < at) await new Promise<void>(resolve => window.setTimeout(resolve, at - performance.now()))
      }
      for (let i = 0; i < count; i++) {
        const target = started + i * period
        // 即使页面遇到调度停顿也不追发短于游戏单步 250 ms 的输入。统计仍按原计划计算。
        await sleepUntil(Math.max(target, earliest))
        earliest = performance.now() + 320
        offsets.push(target)
        const key = i % 2 ? 'ArrowLeft' : 'ArrowRight'
        for (const event of ['keydown', 'keyup']) {
          document.body.dispatchEvent(new KeyboardEvent(event, { code: key, key, bubbles: true, cancelable: true }))
        }
      }
      await sleepUntil(started + 60_000)
      return offsets
    }, { number: player, count: countPerPlayer })
    const presses = planned.length
    await expect.poll(() => {
      const last = probe.sent.at(-1)
      return last && probe.received.some(row =>
        row.socket === last.socket && row.frame.revision === last.revision &&
        (row.frame.resolvedThrough ?? 0) >= last.input.seq)
    }, { timeout: 10_000 }).toBe(true)
    const keys = await probe.keys()
    expect(keys.length).toBe(presses)
    expect(presses).toBe(countPerPlayer)
    if (probe.sent.length !== presses) missing.push(player + ' 发送次数 ' + probe.sent.length + '/' + presses)
    expect(requireValue(keys.at(-1)).at - requireValue(planned[0])).toBeLessThan(60_000)
    for (const [index, key] of keys.entries()) {
      const sample = index + 1
      const next = keys[index + 1]
      const wire = probe.sent.find(entry => entry.at >= key.at && (!next || entry.at < next.at))
      const ack = wire && probe.received.find(row =>
        row.socket === wire.socket && row.at >= wire.at && row.frame.revision === wire.revision &&
        (row.frame.resolvedThrough ?? 0) >= wire.input.seq)
      if (!wire || wire.revision !== start.revision || key.first === undefined || !ack) {
        const reason = !wire ? '未发送' : wire.revision !== start.revision ? '版本改变' :
          key.first === undefined ? '未显示首帧' : '未确认'
        missing.push(player + '/' + sample + ' ' + reason)
        continue
      }
      const expected = tile(x + sample % 2, y)
      expect(wire.input.direction).toBe(index % 2 ? 'W' : 'E')
      const landed = probe.received.some(row => row.socket === wire.socket &&
        row.frame.revision === wire.revision && row.at >= wire.at && row.at <= ack.at &&
        row.frame.self.avatar.tile.x === expected.x && row.frame.self.avatar.tile.y === expected.y)
      rows.push({
        player, sample, scheduled: key.at - requireValue(planned[index]), send: wire.at - key.at,
        first: key.first - key.at, confirmed: ack.at - key.at, landed
      })
    }
    if (!missing.length) await waitTile(page, tile(x + presses % 2, y))
    return { rows, missing }
  } finally {
    await probe.close()
  }
}

async function walk({ browser, baseURL }: Fixture) {
  test.setTimeout(180_000)
  await withPlayers(browser, baseURL, 10, async pages => {
    await Promise.all(pages.map(async page => {
      await page.setViewportSize({ width: 800, height: 480 })
      await enter(page)
    }))
    // 固定地图的两段平地，各自保留东西两格，不共享终点。
    await Promise.all(pages.map((page, i) => teleport(page, tile((i < 5 ? 2 : 66) + 5 * (i % 5), 12))))
    const results = await Promise.all(pages.map(lane))
    const rows = results.flatMap(r => r.rows)
    const missing = results.flatMap(r => r.missing)
    expect(missing, '缺失按键首帧或对应确认的玩家和样本序号').toEqual([])
    expect(rows.length).toBe(10 * countPerPlayer)
    const summary = {
      samples: rows.length, landed: rows.filter(r => r.landed).length,
      dispatchP95: p95(rows.map(r => r.scheduled)), scheduledToPaintP95: p95(rows.map(r => r.scheduled + r.first)),
      sendP95: p95(rows.map(r => r.send)), firstP95: p95(rows.map(r => r.first)),
      confirmedP95: p95(rows.map(r => r.confirmed))
    }
    await report('键盘移动（毫秒）', summary, rows)
    expect(summary.landed).toBe(summary.samples)
    expect(summary.firstP95).toBeLessThanOrEqual(150)
  })
}

async function click({ browser, baseURL }: Fixture) {
  test.setTimeout(180_000)
  await withPlayers(browser, baseURL, 1, async pages => {
    const page = requireValue(pages[0])
    await enter(page)
    await teleport(page, tile(62, 26))
    const probe = await measure(page)
    const rows: { sample: number; shown: number; ticket: number; firstStep: number; arrived: number }[] = []
    try {
      for (let i = 0; i < 20; i++) {
        const before = current(page)
        const target = tile(i % 2 ? 62 : 65, 26)
        expect(before.self.avatar.tile.x).not.toBe(target.x)
        const response = await submit(page, 'MoveTo', () => clickTile(page, target))
        const ticket = MoveTicketSchema.parse(await response.json())
        expect(ticket.steps).toBe(3)
        await waitTile(page, target)
        const revision = current(page).revision
        expect(revision === before.revision).toBe(false)
        const mark = requireValue((await probe.clicks())[i], '未观察到真实点击 ' + (i + 1))
        expect([mark.x, mark.y]).toEqual([target.x, target.y])
        const updates = probe.received.filter(r => r.frame.revision === revision && r.at >= mark.at)
        const first = requireValue(updates.find(r => r.frame.self.avatar.tile.x !== before.self.avatar.tile.x))
        const last = requireValue(updates.find(r => r.frame.self.avatar.tile.x === target.x &&
          r.frame.self.avatar.tile.y === target.y))
        rows.push({
          sample: i + 1, shown: requireValue(mark.first) - mark.at,
          ticket: requireValue(probe.tickets[i]) - mark.at, firstStep: first.at - mark.at, arrived: last.at - mark.at
        })
      }
    } finally {
      await probe.close()
    }
    expect(rows).toHaveLength(20)
    const summary = {
      samples: rows.length, maxShown: Math.max(...rows.map(row => row.shown)),
      shownP95: p95(rows.map(r => r.shown)), ticketP95: p95(rows.map(r => r.ticket)),
      stepP95: p95(rows.map(r => r.firstStep)), arrivedP95: p95(rows.map(r => r.arrived))
    }
    await report('点选寻路（毫秒）', summary, rows)
    expect(summary.maxShown).toBeLessThanOrEqual(200)
  })
}

test('十名操作者连续移动六十秒', { tag: '@load' }, walk)
test('二十次有效点击', { tag: '@load' }, click)
test('五十次独立进入视野唤醒', { tag: '@load' }, waitLatency)
