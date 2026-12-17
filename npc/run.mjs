import { randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { assertCurrent, readSettings, withLock } from '../agent-skill/storage.mjs'
import { decode } from '../agent-skill/validation.mjs'
import { openCheckpoint } from './checkpoint.mjs'
import { choices, incoming, select } from './choices.mjs'
import { decide, ModelFailure, restrictedModel } from './decide.mjs'
import { completePreview, connect, needsLook, OperationError, resolved } from './observe.mjs'
import { loadRole } from './validate.mjs'

/** @import { AccountId, AgentDigest, AgentView, Handle, WorldInfo, WorldRevision } from '../agent-skill/generated/contracts.js' */
/** @import { AgentRequest } from '../agent-skill/objects/AgentRequest.js' */
/** @import { NpcRole } from './NpcRole.js' */
/** @import { NpcChoice } from './NpcChoice.js' */
/** @import { NpcCheckpoint } from './NpcCheckpoint.js' */
/** @typedef {NonNullable<NpcCheckpoint['pending']>} Pending */
/** @typedef {ReturnType<typeof connect>} Send */
/** @typedef {Parameters<typeof decide>[6]} Model */

/** @overload
 * @param {Extract<NpcChoice, {tool:'world.portal'}>} choice
 * @returns {Extract<AgentRequest, {tool:'world.portal'}>}
 */
/** @overload
 * @param {Pending['choice']} choice
 * @returns {AgentRequest}
 */
/** @param {Pending['choice']} choice @returns {AgentRequest} */
export function toRequest(choice) {
  return choice.tool === 'world.portal' ? { tool: choice.tool, ...choice.request } : choice
}

/** @param {Send} send */
async function getSettings(send) {
  try {
    return await send({ tool: 'agent.settings' })
  } catch (error) {
    if (error instanceof OperationError && error.failure.status === 404) return null
    throw error
  }
}

/** @param {Send} send @param {NpcRole} role @param {AccountId} expected @param {Handle} self */
async function verifyFace(send, role, expected, self) {
  const card = await send({ tool: 'self.card' })
  if (card.accountId !== expected || card.handle !== self || !isDeepStrictEqual(card.face, role.face)) {
    throw new Error('当前名片与受托 NPC 不匹配，请持有人核对')
  }
}

/** @param {Send} send @param {NpcRole} role @param {WorldInfo} info */
async function entry(send, role, info) {
  if (!info.maps.some(map => map.zoneId === role.zoneId)) return null
  const atlas = await send({ tool: 'world.atlas' })
  if (atlas.mp < info.rules.entryCost || !atlas.zones.some(zone =>
    zone.zoneId === role.zoneId && zone.isOpen && zone.online < zone.capacity)) return null
  return decode('EnterWorldRequest', { zoneId: role.zoneId, expected: atlas.revision })
}

/** @param {AgentView} view @param {NpcChoice} choice */
function source(view, choice) {
  if (choice.tool !== 'agent.act') return null
  const { action } = choice
  switch (action.kind) {
    case 'Body': return view.me?.body
    case 'Greet': return view.nearby.find(person => person.handle === action.to)
    case 'Say': return view.chats.find(chat => chat.conversation === action.to)
    case 'Answer': {
      const to = action.to
      const invite = view.invites.find(item => typeof to === 'string'
        ? item.kind === 'Acquaint' && '@' + item.from === to
        : item.kind === 'ToCircle' && to.kind === 'ToCircle' && item.circle === to.circle)
      return invite && { from: invite.from, kind: invite.kind }
    }
  }
}

/**
 * @param {Send} send
 * @param {string} roleId
 * @param {NpcRole} role
 * @param {AccountId} expected
 * @param {Handle} self
 * @param {NpcCheckpoint} state
 * @param {AgentView} view
 * @param {WorldInfo} info
 * @param {WorldRevision} control
 * @param {'program'|'agent'} driver
 * @param {AbortSignal} signal
 * @param {Model} model
 * @returns {Promise<Pending | null>}
 */
async function propose(send, roleId, role, expected, self, state, view, info, control, driver, signal, model) {
  const owner = await getSettings(send)
  if (!owner) return null
  const rights = owner.settings
  const enter = !view.me ? await entry(send, role, info) : null
  const observed = await completePreview(send, role, self, rights, view, info)
  const key = decode('IdempotencyKey', randomUUID())
  const offered = enter ? [] : choices(role, rights, self, observed, state, info, Date.now(), key)
  if (!enter && !offered.length) return null
  const chat = observed.chats[0]
  const lines = chat ? incoming(chat, self) : []
  const decision = enter ? null : await decide(driver, roleId, role, offered, lines, signal, model)
  const choice = select(role, offered, decision)
  if (!enter && !choice) return null

  const gate = await send({ tool: 'agent.gate' })
  if (gate.blockers.length || gate.presence.delegation !== 'Agent' ||
      gate.presence.scene !== observed.me?.scene || gate.presence.revision !== control ||
      (enter && enter.expected !== control)) return null
  await verifyFace(send, role, expected, self)
  if (!isDeepStrictEqual(owner, await getSettings(send))) return null
  const freshInfo = await send({ tool: 'world.info' })
  if (!isDeepStrictEqual(info, freshInfo)) return null
  const current = await send({ tool: 'agent.look' })
  if (enter) {
    if (current.me || !isDeepStrictEqual(enter, await entry(send, role, freshInfo))) return null
    return { choice: { tool: 'world.enter', ...enter }, startedAtMs: Date.now() }
  }
  if (!choice || !decision || current.me?.revision !== observed.me?.revision ||
      current.me?.scene !== observed.me?.scene ||
      (choice.tool === 'world.portal' && !isDeepStrictEqual(current.me?.tile, observed.me?.tile))) return null
  const latest = await completePreview(send, role, self, rights, current, freshInfo)
  const stillValid = choices(role, rights, self, latest, state, freshInfo, Date.now(), key)
    .some(candidate => isDeepStrictEqual(candidate, offered[decision.index]))
  if (!stillValid || !isDeepStrictEqual(source(observed, choice), source(latest, choice))) return null
  const startedAtMs = Date.now()
  if (choice.tool === 'agent.act' && choice.action.kind === 'Say') {
    const sourceSeq = lines.at(-1)?.seq
    if (!sourceSeq || chat?.conversation !== choice.action.to) return null
    return { choice, startedAtMs, sourceSeq }
  }
  return { choice, startedAtMs }
}

/** @param {NpcCheckpoint} state @param {boolean} success @returns {NpcCheckpoint} */
function finish(state, success) {
  const { position, greetedAt, pending } = state
  const choice = pending?.choice
  if (success && pending && choice?.tool === 'agent.act' && choice.action.kind === 'Greet') {
    return { position, greetedAt: { ...greetedAt, [choice.action.to]: pending.startedAtMs } }
  }
  return { position, greetedAt }
}

/** @param {unknown} error @param {number} backoff */
export function delayFor(error, backoff) {
  if (error instanceof ModelFailure) return backoff
  if (error instanceof OperationError) {
    const { exit, status, retryAfterMs } = error.failure
    if (status === 423) return 30_000
    if (status === 429) return Math.max(1, retryAfterMs ?? backoff)
    if (status === 409 && error.failure.reason !== 'wait already pending') return backoff
    if (exit === 13 || (status !== undefined && status >= 500)) return backoff
  }
  throw error
}

/**
 * @param {string} roleId
 * @param {string} home
 * @param {AccountId} expected
 * @param {'program' | 'agent'} driver
 * @param {number} minutes
 * @param {AbortSignal} signal
 * @param {Model} [model]
 */
export async function run(roleId, home, expected, driver, minutes, signal, model) {
  const duration = Math.floor(minutes * 60_000)
  if (!Number.isFinite(minutes) || duration <= 0 || duration > 2147483647 ||
      !isAbsolute(home) || (driver !== 'program' && driver !== 'agent')) throw new Error('NPC 启动参数无效')
  decode('AccountId', expected)
  const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
  const rel = relative(root, await realpath(home))
  if (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) throw new Error('资料目录须在仓库外')
  const role = await loadRole(roleId)
  if (driver === 'agent' && !model) await restrictedModel()
  const deadline = Date.now() + duration
  const stop = AbortSignal.any([signal, AbortSignal.timeout(duration)])
  if (stop.aborted) return
  await withLock(home, 'npc', () => withLock(home, 'wait', async () => {
    const settings = await readSettings(home)
    if (settings.accountId !== expected) throw new Error('配对目录与指定账号不符')
    const store = await openCheckpoint(home, roleId, settings)
    let state = await store.read()
    const send = connect(home, settings.generation, stop)
    let backoff = 500
    let waitAfterRejection = false
    /** @type {Handle | undefined} */
    let self
    /** @type {AgentDigest | undefined} */
    let batch
    /** @type {AgentView | undefined} */
    let receipt
    while (!stop.aborted && Date.now() < deadline) {
      try {
        if (!self) {
          const actor = await send({ tool: 'identity.me' })
          if (actor.via !== 'Agent' || actor.account.id !== expected) throw new Error('未验证受托身份')
          self = actor.account.handle
        }
        const gate = await send({ tool: 'agent.gate' })
        if (gate.blockers.length || gate.presence.delegation !== 'Agent') {
          batch = undefined
          receipt = undefined
          await sleep(30_000, undefined, { signal: stop })
          continue
        }
        await verifyFace(send, role, expected, self)
        const info = await send({ tool: 'world.info' })
        const refresh = batch ? needsLook(batch, state.position) : false
        const snapshot = refresh ? undefined : batch?.view ?? receipt
        receipt = undefined
        const view = snapshot ?? await send({ tool: 'agent.look' })
        if (state.pending) {
          if (!await resolved(send, role, self, state.pending, view, info)) {
            throw new Error('NPC 写入结果仍不明确，已暂停。请先核对检查点与实际状态')
          }
          state = finish(state, true)
          await store.save(state)
        }
        const consistent = gate.presence.scene === view.me?.scene &&
          (!view.me || view.me.revision === gate.presence.revision)
        const pending = consistent && !waitAfterRejection
          ? await propose(send, roleId, role, expected, self, state, view,
            info, gate.presence.revision, driver, stop, model)
          : null
        waitAfterRejection = false
        if (pending) {
          stop.throwIfAborted()
          await assertCurrent(home, settings.generation)
          state = { ...state, pending }
          await store.save(state)
          const { choice } = pending
          try {
            if (choice.tool === 'agent.act') {
              receipt = await send(choice)
            } else if (choice.tool === 'world.enter') {
              const entered = await send(choice)
              if (!entered.presence.scene || entered.presence.revision === choice.expected) {
                throw new Error('入区结果待核对')
              }
            } else {
              const status = await send(toRequest(choice))
              if (status.avatar.accountId !== expected || status.avatar.scene !== choice.destination ||
                  !status.avatar.tile) throw new Error('过门结果待核对')
            }
          } catch (error) {
            if (error instanceof OperationError && error.definiteRejection) {
              state = finish(state, false)
              await store.save(state)
              // An unchanged full zone or blocked door must not trigger a rapid series of writes.
              waitAfterRejection = error.failure.status === 409 &&
                (choice.tool === 'world.enter' || choice.tool === 'world.portal')
            }
            throw error
          }
          state = finish(state, true)
          await store.save(state)
          if (choice.tool !== 'agent.act') receipt = await send({ tool: 'agent.look' })
        }
        if (batch) {
          state = { ...state, position: { epoch: batch.epoch, after: batch.cursor } }
          await store.save(state)
          batch = undefined
        }
        backoff = 500
        if (receipt && (receipt.invites.length || receipt.chats.length ||
            (receipt.me?.body.kind === 'Idle' && role.motion !== 'Idle'))) continue
        receipt = undefined
        const timeout = Math.min(info.rules.observeMaxWaitSec, Math.floor((deadline - Date.now()) / 1000))
        if (timeout < 1) {
          await sleep(Math.max(1, deadline - Date.now()), undefined, { signal: stop })
          return
        }
        batch = await send({ tool: 'agent.wait', timeout, ...(state.position ?? { after: 0 }) })
      } catch (error) {
        if (stop.aborted) return
        const delay = delayFor(error, backoff)
        backoff = Math.min(30_000, backoff * 2)
        receipt = undefined
        batch = undefined
        await sleep(Math.min(delay, deadline - Date.now()), undefined, { signal: stop })
          .catch(error => { if (!stop.aborted) throw error })
      }
    }
  }))
}

async function main() {
  const [roleId, home, account, driver, duration] = process.argv.slice(2)
  if (process.argv.length !== 7 || !roleId || !home ||
      (driver !== 'program' && driver !== 'agent')) {
    throw new Error('用法 node npc/run.mjs 角色代号 绝对资料目录 账号UUID program|agent 分钟')
  }
  const controller = new AbortController()
  const cancel = () => controller.abort()
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  try {
    await run(roleId, home, decode('AccountId', account), driver, Number(duration), controller.signal)
  } finally {
    process.off('SIGINT', cancel)
    process.off('SIGTERM', cancel)
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((/** @type {unknown} */ error) => {
    console.error(error instanceof OperationError ? error.message : 'NPC 已停止，请核实参数、绑定、配置和检查点')
    process.exitCode = 1
  })
}
