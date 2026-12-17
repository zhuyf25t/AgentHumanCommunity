import { decode } from '../agent-skill/validation.mjs'
import { decodeDecision, freeze, replyText } from './validate.mjs'

/** @import { AgentSettings, AgentView, ChatBrief, Handle, IdempotencyKey, WorldInfo } from '../agent-skill/generated/contracts.js' */
/** @import { NpcRole } from './NpcRole.js' */
/** @import { NpcChoice } from './NpcChoice.js' */
/** @import { NpcDecision } from './NpcDecision.js' */
/** @import { NpcCheckpoint } from './NpcCheckpoint.js' */

/** @param {ChatBrief} chat @param {Handle} self */
export function incoming(chat, self) {
  const lastMine = chat.lines.reduce((seq, line) =>
    'from' in line && line.from === self ? Math.max(seq, line.seq) : seq, 0)
  return chat.lines.filter(line =>
    line.seq > lastMine && 'from' in line && line.from !== self &&
    (chat.place.kind !== 'Dm' || line.from === chat.place.handle))
}

/**
 * A Dm preview is already scoped to the viewer's authorized conversation.
 * Permanent friendship requires separate current evidence.
 * @param {NpcRole} role
 * @param {AgentSettings} rights
 * @param {AgentView} view
 * @param {ChatBrief} chat
 * @param {boolean} inZone
 */
export function replyAllowed(role, rights, view, chat, inZone) {
  const { place } = chat
  if (chat.unread < 1 || place.kind === 'InGroup' || !role.replyIn.includes(place.kind)) return false
  if (place.kind === 'InCircle') {
    return rights.replies !== 'PermanentFriends' && inZone && view.me?.inCircle !== undefined &&
      view.circles.some(circle => circle.id === view.me?.inCircle && circle.conversation === chat.conversation)
  }
  const tie = view.nearby.find(person => person.handle === place.handle)?.tie
  if (rights.replies === 'PermanentFriends') return tie === 'Friend'
  return tie === undefined || tie === 'Friend' || tie === 'TempFriend' || tie === 'Pending'
}

/**
 * @param {NpcRole} role
 * @param {AgentSettings} rights
 * @param {Handle} self
 * @param {AgentView} view
 * @param {NpcCheckpoint} state
 * @param {WorldInfo} info
 * @param {number} nowMs
 * @param {IdempotencyKey} key
 * @returns {readonly NpcChoice[]}
 */
export function choices(role, rights, self, view, state, info, nowMs, key) {
  if (state.pending || !rights) return []
  const { me } = view
  const { rules } = info
  const here = info.maps.find(map => map.scene === me?.scene && map.zoneId === role.zoneId)
  const committed = me?.body.kind === 'GoTo' || me?.body.kind === 'Stay'
  /** @type {NpcChoice[]} */
  const options = []
  if (me && here && me.body.kind !== role.motion &&
      (role.motion === 'Idle' || (me.body.kind === 'Idle' && me.mp >= rules.mpPerTileWalked))) {
    options.push({
      tool: 'agent.act', action: {
        kind: 'Body', mode: { kind: role.motion }, expected: me.revision
      }
    })
  }
  if (!me?.cooldownSec) {
    for (const invite of view.invites) {
      if (rights.autoAccept === 'Never' || invite.from === self) continue
      const tie = view.nearby.find(person => person.handle === invite.from)?.tie
      if (tie === 'Blocked') continue
      if (invite.kind === 'Acquaint' && invite.expiresInSec > 0 &&
          rights.autoAccept === 'Everyone' && role.accept.includes('Acquaint')) {
        options.push({
          tool: 'agent.act', action: { kind: 'Answer', to: `@${invite.from}`, accept: true }
        })
      }
      if (invite.kind === 'ToCircle' && me && here && !committed && role.motion !== 'Idle' &&
          role.accept.includes('ToCircle') && (rights.autoAccept === 'Everyone' ||
            tie === 'Friend' || tie === 'TempFriend') &&
          view.circles.some(circle => circle.id === invite.circle && !circle.conversation)) {
        options.push({
          tool: 'agent.act',
          action: { kind: 'Answer', to: { kind: 'ToCircle', circle: invite.circle }, accept: true }
        })
      }
    }
    if (!me || me.mp >= rules.messageCost) {
      for (const chat of view.chats) {
        if (!replyAllowed(role, rights, view, chat, Boolean(here))) continue
        const lines = incoming(chat, self)
        if (!lines.length) continue
        if (lines.some(line => line.flags?.length !== 0)) {
          if (rights.injection === 'IgnoreAndLog') continue
          return []
        }
        options.push({
          tool: 'agent.act', action: {
            kind: 'Say', to: chat.conversation, text: role.reply, key
          }
        })
        break
      }
    }
    const recent = Object.values(state.greetedAt).filter(at =>
      typeof at === 'number' && at > nowMs - 3_600_000 && at <= nowMs).length
    if (me && here && me.mp >= rules.acquaintCost && recent < Math.min(role.greets, rights.greets)) {
      for (const person of view.nearby) {
        if (person.handle === self || person.tie !== 'Stranger' || person.dist > rules.interactRadius ||
            Object.hasOwn(state.greetedAt, person.handle) ||
            view.invites.some(invite => invite.from === person.handle)) continue
        options.push({
          tool: 'agent.act', action: { kind: 'Greet', to: person.handle, key, opening: role.opening }
        })
      }
    }
  }
  if (me && here && !committed && role.allowPortals && role.motion !== 'Idle') {
    for (const { entrance, destination } of view.portals) {
      if (Math.abs(entrance.x - me.tile.x) + Math.abs(entrance.y - me.tile.y) !== 1 ||
          entrance.x < 0 || entrance.x >= here.width || entrance.y < 0 || entrance.y >= here.height ||
          destination === me.scene || !info.maps.some(map =>
            map.zoneId === role.zoneId && map.scene === destination)) continue
      options.push({ tool: 'world.portal', request: { expected: me.revision, entrance }, destination })
    }
  }
  return freeze(structuredClone(options))
}

/**
 * @param {NpcRole} role
 * @param {readonly NpcChoice[]} offered
 * @param {NpcDecision} decision
 * @returns {NpcChoice | null}
 */
export function select(role, offered, decision) {
  try {
    const answer = decodeDecision(decision)
    if (!answer) return null
    const choice = offered[answer.index]
    if (!choice) return null
    if (choice.tool === 'world.portal') {
      return answer.text === undefined && role.allowPortals && role.motion !== 'Idle' ? choice : null
    }
    if (choice.tool !== 'agent.act') return null
    const { action } = choice
    switch (action.kind) {
      case 'Say': {
        const text = replyText(answer.text ?? role.reply, role.maxChars)
        return freeze({ tool: 'agent.act', action: { ...action, text } })
      }
      case 'Greet':
      case 'Answer':
      case 'Body':
        if (answer.text !== undefined) return null
        decode('AgentAction', action)
        return choice
      default:
        return null
    }
  } catch {
    return null
  }
}
