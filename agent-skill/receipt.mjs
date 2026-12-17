/** @import { EventEpoch, AgentDigest, AgentView, Line } from './generated/contracts.js' */
/** @typedef {Readonly<{epoch: EventEpoch, after: number}>} DeliveryPoint */
/** @typedef {Readonly<{epoch?: EventEpoch, after: number}>} Position */
import { callAgent } from './client.mjs'
import { bindingPath } from './memory.mjs'
import { digestText, failureText, jsonText } from './render.mjs'
import { assertCurrent, readOptional, readSettings, record, safePath, withLock, writeAtomic } from './storage.mjs'
import { decode, parseJson } from './validation.mjs'

/** @param {unknown} value @returns {value is number} */
function counter(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** @param {string} path @returns {Promise<Position|null>} */
async function loadPosition(path) {
  const raw = await readOptional(path)
  if (raw === null) return null
  try {
    /** @type {unknown} */
    const value = parseJson(raw)
    if (counter(value) && /^\d+$/u.test(raw.trim())) return { after: value }
    if (record(value) && Object.keys(value).length === 2 && counter(value.after) &&
        /"after"\s*:\s*\d+\s*[,}]/u.test(raw)) {
      return { epoch: decode('EventEpoch', value.epoch), after: value.after }
    }
  } catch {
    // Do not expose the contents of damaged local files in a protocol response.
  }
  throw new Error('cursor.json 损坏，请先备份并恢复已确认的交付位置。')
}

/** @param {string} home @param {string} generation @returns {Promise<Position>} */
export async function receivePosition(home, generation) {
  const current = await loadPosition(await bindingPath(home, generation, 'cursor.json'))
  if (current) return current
  // Old unscoped numeric positions have no proof of identity. A positive
  // after without epoch only requests a gap recovery, never a skip.
  const legacy = await loadPosition(await safePath(home, 'cursor.json'))
  return { after: legacy && legacy.epoch === undefined ? legacy.after : 0 }
}

/** @param {Position} position @returns {DeliveryPoint|null} */
export function confirmed(position) {
  return position.epoch === undefined ? null : { epoch: position.epoch, after: position.after }
}

/** @param {string} home @param {string} generation @returns {Promise<DeliveryPoint|null>} */
export async function readCursor(home, generation) {
  const position = await receivePosition(home, generation)
  await assertCurrent(home, generation)
  return confirmed(position)
}

/** @param {readonly Line[]} lines */
function ascending(lines) {
  let prior = 0
  for (const line of lines) {
    if (!counter(line.seq) || line.seq <= prior) throw new Error('消息预览的序号没有严格递增。')
    prior = line.seq
  }
}

/** Cross-field invariants that a structural JSON schema cannot express.
 * @param {AgentView} view */
export function checkedView(view) {
  if (!view.me && (view.nearby.length || view.portals.length || view.circles.length)) {
    throw new Error('总图观察不应包含场景内的人、门或圈。')
  }
  if (new Set(view.chats.map(chat => chat.conversation)).size !== view.chats.length ||
      new Set(view.nearby.map(player => player.handle)).size !== view.nearby.length ||
      new Set(view.circles.map(circle => circle.id)).size !== view.circles.length ||
      new Set(view.portals.map(portal => portal.entrance.x + ',' + portal.entrance.y)).size !== view.portals.length) {
    throw new Error('观察中出现重复的会话、玩家、圈或门。')
  }
  for (const chat of view.chats) {
    if (chat.lines.length > chat.unread) throw new Error('消息预览多于实际未读数量。')
    ascending(chat.lines)
  }
  return view
}

/** @param {Position} start @param {unknown} value */
export function checkedDigest(start, value) {
  const digest = decode('AgentDigest', value)
  checkedView(digest.view)
  if (!counter(digest.cursor) || typeof digest.gap !== 'boolean') throw new Error('事件游标无效。')
  const reset = start.epoch === undefined ? start.after > 0 : start.epoch !== digest.epoch
  if (!digest.gap && (reset || digest.cursor < start.after)) throw new Error('事件流发生重置，但回执未报告缺口。')
  let previous = reset || digest.cursor < start.after ? 0 : start.after
  for (const { seq, event } of digest.events) {
    if (!counter(seq) || seq <= previous || seq > digest.cursor) throw new Error('事件序号与交付位置不符。')
    if (event.kind === 'Digest') ascending(event.lines)
    previous = seq
  }
  return digest
}

/** @param {string} home @param {string} generation @param {DeliveryPoint|null} expected
 *  @param {AgentDigest} digest @param {AbortSignal} [signal] */
export async function commitCursor(home, generation, expected, digest, signal) {
  const next = checkedDigest(expected ?? { after: 0 }, digest)
  const data = JSON.stringify({ epoch: next.epoch, after: next.cursor }) + '\n'
  await withLock(home, 'update', async () => {
    const path = await bindingPath(home, generation, 'cursor.json')
    const current = await receivePosition(home, generation)
    const old = confirmed(current)
    if (old?.after !== expected?.after || old?.epoch !== expected?.epoch) {
      throw new Error('已确认的交付位置已更改，请从本地游标恢复。')
    }
    checkedDigest(current, next)
    await assertCurrent(home, generation)
    signal?.throwIfAborted()
    await writeAtomic(path, data)
  })
}

/** @param {string} home @param {number} timeout @param {boolean} json @param {AbortSignal} signal
 *  @param {(text:string, exit:number) => Promise<void>} output */
export async function waitOnce(home, timeout, json, signal, output) {
  if (!Number.isInteger(timeout) || timeout < 0 || timeout > 25) throw new Error('超时须为 0 至 25 秒的整数。')
  return withLock(home, 'wait', async () => {
    signal.throwIfAborted()
    const { generation } = await readSettings(home)
    const position = await receivePosition(home, generation)
    const reply = await callAgent(home, { tool: 'agent.wait', ...position, timeout }, signal, generation)
    signal.throwIfAborted()
    if (!reply.ok) {
      await output(json ? jsonText(reply) : failureText(reply), reply.exit)
      return reply.exit
    }
    if (reply.tool !== 'agent.wait') throw new Error('等待回执类型错误。')
    const digest = checkedDigest(position, reply.value)
    const text = json ? jsonText(digest) : await digestText(home, generation, digest)
    await assertCurrent(home, generation)
    signal.throwIfAborted()
    await output(text, 0)
    signal.throwIfAborted()
    await commitCursor(home, generation, confirmed(position), digest, signal)
    return 0
  })
}
