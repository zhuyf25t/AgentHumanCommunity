import { createHash } from 'node:crypto'
import { assertCurrent, readOptional, safePath, withLock, writeAtomic } from '../agent-skill/storage.mjs'
import { decode, parseJson } from '../agent-skill/validation.mjs'
import { record } from './validate.mjs'

/** @import { NpcCheckpoint } from './NpcCheckpoint.js' */
/** @import { LocalSettings } from '../agent-skill/objects/LocalSettings.js' */
/** @typedef {NonNullable<NpcCheckpoint['pending']>} Pending */

/** @param {unknown} value */
function natural(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('无效的 NPC 进度')
  return value
}

/** @param {unknown} raw @returns {Pending['choice']} */
function decodeChoice(raw) {
  if (record(raw, ['tool', 'request', 'destination']) && raw.tool === 'world.portal') {
    return {
      tool: 'world.portal', request: decode('UsePortalRequest', raw.request),
      destination: decode('SceneId', raw.destination)
    }
  }
  if (record(raw, ['tool', 'zoneId', 'expected']) && raw.tool === 'world.enter') {
    return { tool: 'world.enter', ...decode('EnterWorldRequest', { zoneId: raw.zoneId, expected: raw.expected }) }
  }
  if (record(raw, ['tool', 'action']) && raw.tool === 'agent.act') {
    const action = decode('AgentAction', raw.action)
    switch (action.kind) {
      case 'Body':
        if (action.mode.kind === 'Idle' || action.mode.kind === 'Wander' || action.mode.kind === 'SeekCrowd') {
          return { tool: 'agent.act', action }
        }
        break
      case 'Greet':
        if (action.opening) return { tool: 'agent.act', action }
        break
      case 'Answer':
        if (action.accept && (typeof action.to === 'string' || action.to.kind === 'ToCircle')) {
          return { tool: 'agent.act', action }
        }
        break
      case 'Say':
        decode('ConversationId', action.to)
        if (action.text.startsWith('【Agent NPC】')) return { tool: 'agent.act', action }
        break
    }
  }
  throw new Error('无效的 NPC 待确认动作')
}

/** @param {unknown} raw @returns {NpcCheckpoint} */
export function decodeCheckpoint(raw) {
  if (!record(raw, ['position', 'greetedAt'], ['pending'])) throw new Error('无效的 NPC 检查点')
  const { position, greetedAt, pending } = raw
  if (position !== null && !record(position, ['epoch', 'after'])) throw new Error('无效的 NPC 游标')
  if (greetedAt === null || typeof greetedAt !== 'object' || Array.isArray(greetedAt)) {
    throw new Error('无效的 NPC 搭话记录')
  }
  const contacts = Object.entries(greetedAt).map(
    /** @returns {[string, number]} */ ([name, at]) => [decode('Handle', name), natural(at)])
  /** @type {NpcCheckpoint} */
  const base = {
    position: position && { epoch: decode('EventEpoch', position.epoch), after: natural(position.after) },
    greetedAt: Object.fromEntries(contacts)
  }
  if (!Object.hasOwn(raw, 'pending')) return base
  if (!record(pending, ['choice', 'startedAtMs'], ['sourceSeq'])) throw new Error('待确认动作缺少信息')
  const choice = decodeChoice(pending.choice)
  const startedAtMs = natural(pending.startedAtMs)
  if (choice.tool === 'agent.act' && choice.action.kind === 'Say') {
    const sourceSeq = decode('MessageSeq', pending.sourceSeq)
    if (sourceSeq < 1) throw new Error('无效的回复依据')
    return { ...base, pending: { choice, startedAtMs, sourceSeq } }
  }
  if (Object.hasOwn(pending, 'sourceSeq')) throw new Error('不应存在回复依据')
  return { ...base, pending: { choice, startedAtMs } }
}

/** @param {string} home @param {string} roleId @param {LocalSettings} settings */
export async function openCheckpoint(home, roleId, settings) {
  const { server, accountId, generation } = settings
  const scope = createHash('sha256').update(JSON.stringify([server, roleId, accountId, generation])).digest('hex')
  const file = await safePath(home, 'npc', scope, 'npc-state.json')
  return {
    async read() {
      const data = await readOptional(file)
      if (data === null) return decodeCheckpoint({ position: null, greetedAt: {} })
      try {
        return decodeCheckpoint(parseJson(data))
      } catch {
        throw new Error('NPC 检查点损坏，请先核实待确认动作')
      }
    },
    /** @param {NpcCheckpoint} state */
    async save(state) {
      await withLock(home, 'update', async () => {
        await assertCurrent(home, generation)
        await writeAtomic(file, JSON.stringify(decodeCheckpoint(state)) + '\n')
      })
    }
  }
}
