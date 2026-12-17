import { isDeepStrictEqual } from 'node:util'
import { callAgent } from '../agent-skill/client.mjs'
import { assertCurrent } from '../agent-skill/storage.mjs'
import { decode } from '../agent-skill/validation.mjs'
import { incoming, replyAllowed } from './choices.mjs'

/** @import { AgentRequest } from '../agent-skill/objects/AgentRequest.js' */
/** @import { AgentReply } from '../agent-skill/objects/AgentReply.js' */
/** @import { AgentDigest, AgentSettings, AgentView, ConversationId, Handle, Line, MessageSeq, PlayerCard, ToolOutputs, WorldInfo } from '../agent-skill/generated/contracts.js' */
/** @typedef {ToolOutputs & { 'self.card': PlayerCard }} Responses */
/** @import { NpcCheckpoint } from './NpcCheckpoint.js' */
/** @import { NpcRole } from './NpcRole.js' */
/** @typedef {NonNullable<NpcCheckpoint['pending']>} Pending */
/** @typedef {ReturnType<typeof connect>} Session */

export class OperationError extends Error {
  /** @param {AgentRequest['tool']} tool @param {Extract<AgentReply,{ ok: false }>} failure */
  constructor(tool, failure) {
    super(failure.status === 401 ? 'NPC 凭证已失效，请重新配对' :
      tool === 'agent.wait' && failure.status === 409 && failure.reason === 'wait already pending'
        ? '已有等待请求，请检查其他进程' :
      'NPC 服务调用失败 ' + tool + ' (' + (failure.status ?? failure.exit) + ')')
    this.tool = tool
    this.failure = failure
  }

  get definiteRejection() {
    const { status, exit } = this.failure
    return exit === 14 || (status !== undefined && status >= 400 && status < 500)
  }
}

/**
 * @template {AgentRequest['tool']} T
 * @param {AgentReply} reply
 * @param {T} tool
 * @returns {reply is AgentReply & {ok: true, tool:T, value:Responses[T]}}
 */
function isReply(reply, tool) {
  return reply.ok && reply.tool === tool
}

/** @param {string} home @param {string} generation @param {AbortSignal} signal */
export function connect(home, generation, signal) {
  /**
   * @template {AgentRequest['tool']} T
   * @param {AgentRequest & { tool: T }} request
   * @returns {Promise<Responses[T]>}
   */
  return async function send(request) {
    signal.throwIfAborted()
    await assertCurrent(home, generation)
    signal.throwIfAborted()
    const result = await callAgent(home, request, signal, generation)
    if (!result.ok) throw new OperationError(request.tool, result)
    if (!isReply(result, request.tool)) throw new Error('NPC 收到不匹配的回执')
    return result.value
  }
}

/**
 * @param {Session} send
 * @param {ConversationId} conversation
 * @param {MessageSeq | undefined} before
 * @param {number} remaining
 * @returns {AsyncGenerator<Line>}
 */
async function* history(send, conversation, before, remaining) {
  while (remaining > 0) {
    const limit = Math.min(remaining, 20)
    const page = await send({ tool: 'agent.history', conversation, limit,
      ...(before === undefined ? {} : { before }) })
    if (page.length > limit) throw new Error('聊天记录超出请求范围')
    for (const line of page) {
      if (before !== undefined && line.seq >= before) throw new Error('聊天记录顺序异常')
      before = line.seq
      remaining--
      yield line
    }
    if (page.length < limit) return
  }
}

/**
 * Only inspect history for a currently authorized reply. Never mark messages read here.
 * @param {Session} send
 * @param {NpcRole} role
 * @param {Handle} self
 * @param {AgentSettings} rights
 * @param {AgentView} view
 * @param {WorldInfo} info
 * @returns {Promise<AgentView>}
 */
export async function completePreview(send, role, self, rights, view, info) {
  const inZone = info.maps.some(map => map.zoneId === role.zoneId && map.scene === view.me?.scene)
  const chats = []
  for (const chat of view.chats) {
    if (!replyAllowed(role, rights, view, chat, inZone)) continue
    const earlier = []
    if (chat.unread > chat.lines.length && chat.lines[0]) {
      for await (const line of history(send, chat.conversation, chat.lines[0].seq, chat.unread - chat.lines.length)) {
        earlier.push(line)
      }
    }
    const full = { ...chat, lines: [...earlier.reverse(), ...chat.lines] }
    const lines = incoming(full, self)
    if (!lines.length || (lines.some(line => line.flags?.length !== 0) && rights.injection === 'IgnoreAndLog')) continue
    chats.push(full)
    break
  }
  return { ...view, chats }
}

/**
 * @param {AgentDigest} digest
 * @param {NpcCheckpoint['position']} position
 */
export function needsLook(digest, position) {
  const reset = digest.gap || Boolean(position &&
    (position.epoch !== digest.epoch || position.after > digest.cursor))
  let previous = reset ? 0 : position?.after ?? 0
  for (const envelope of digest.events) {
    if (envelope.seq <= previous || envelope.seq > digest.cursor) throw new Error('事件序列异常')
    previous = envelope.seq
  }
  return reset
}

/**
 * A pending write is evidence to reconcile, never an instruction to replay.
 * @param {Session} send
 * @param {NpcRole} role
 * @param {Handle} self
 * @param {Pending} pending
 * @param {AgentView} view
 * @param {WorldInfo} info
 * @returns {Promise<boolean>}
 */
export async function resolved(send, role, self, pending, view, info) {
  const { choice, sourceSeq } = pending
  const { me } = view
  if (choice.tool === 'world.enter') {
    if (!info.maps.some(map => map.zoneId === choice.zoneId)) return true
    if (!me) {
      const atlas = await send({ tool: 'world.atlas' })
      return !atlas.zones.some(zone => zone.zoneId === choice.zoneId && zone.isOpen)
    }
    return me.revision !== choice.expected && info.maps.some(map =>
      map.scene === me.scene && map.zoneId === choice.zoneId && map.zoneId === role.zoneId)
  }
  if (choice.tool === 'world.portal') {
    if (!info.maps.some(map => map.scene === choice.destination && map.zoneId === role.zoneId)) return true
    return me?.scene === choice.destination && me.revision !== choice.request.expected
  }
  const { action } = choice
  switch (action.kind) {
    case 'Body':
      return !me || me.revision !== action.expected || isDeepStrictEqual(me.body, action.mode)
    case 'Greet':
      return view.nearby.some(person => person.handle === action.to && person.tie !== 'Stranger') ||
        view.chats.some(chat => chat.place.kind === 'Dm' && chat.place.handle === action.to)
    case 'Answer': {
      const to = action.to
      return !view.invites.some(invite => typeof to === 'string'
        ? invite.kind === 'Acquaint' && '@' + invite.from === to
        : invite.kind === 'ToCircle' && to.kind === 'ToCircle' && invite.circle === to.circle)
    }
    case 'Say': {
      if (!sourceSeq) return false
      const conversation = decode('ConversationId', action.to)
      for await (const line of history(send, conversation, undefined, Number.MAX_SAFE_INTEGER)) {
        if (line.seq <= sourceSeq) break
        if ('from' in line && line.from === self && line.via === 'Agent' && line.text === action.text) return true
      }
      return false
    }
  }
}
