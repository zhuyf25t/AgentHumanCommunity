import { decode } from '../../agent-skill/validation.mjs'

export const account = decode('AccountId', '10000000-0000-4000-8000-000000000001')
export const self = decode('Handle', 'npc_test')
export const conversation = decode('ConversationId', '20000000-0000-4000-8000-000000000001')
export const circle = decode('CircleId', '30000000-0000-4000-8000-000000000001')
export const key = decode('IdempotencyKey', '40000000-0000-4000-8000-000000000001')
export const stamp = '2026-01-02T00:00:00.000Z'
export const epoch = decode('EventEpoch', 'f'.repeat(32))
export const revision = decode('WorldRevision', 'a'.repeat(32))
export const nextRevision = decode('WorldRevision', 'b'.repeat(32))

export const rights = decode('AgentSettings', {
  circles: 1, greets: 3, replies: 'FriendsAndCircles', budget: 'Standard',
  injection: 'PauseAndAsk', lightReader: true, autoAccept: 'Everyone', reports: 'EachSession'
})

export const info = decode('WorldInfo', {
  release: 'rel-' + 'a'.repeat(64),
  maps: ['plaza', 'hall', 'field'].map(scene => ({
    scene, zoneId: scene === 'field' ? 'athletics' : 'auditorium',
    width: 20, height: 20, tileSizePx: 16, attribution: 'Synthetic campus'
  })),
  rules: {
    entryCost: 20, mpMax: 100, mpRegenPerSec: 4, mpPerTileWalked: 0.5, teleportBaseCost: 20,
    teleportCostPerTile: 0.1, teleportMaxCost: 60, circleCreateCost: 15, acquaintCost: 8,
    messageCost: 1, repelCost: 10, hpMax: 100, hpRegenPerMin: 6, repelDamage: 25,
    knockoutCooldownSec: 300, visionRadius: 10, interactRadius: 4, repelRadius: 3, circleRadius: 4,
    walkSpeedTilesPerSec: 4, moveMaxSteps: 40, inviteTtlSec: 600, missedKeepDays: 7, pendingRequestCap: 20,
    formingSec: 90, settleQuorum: 3, scatterGraceSec: 30, settledIdleExpireHours: 72,
    tempFriendTtlHours: 24, wsPingSec: 20, connectionTimeoutSec: 45, presenceGraceSec: 90,
    agentTimeoutSec: 60, observeMaxWaitSec: 25, promoteMinMessagesEach: 3
  }
})

export const stranger = {
  handle: 'visitor', name: '路人', via: 'Human', dist: 2, dir: 'E', tie: 'Stranger', bio: '', tags: []
}
export const question = {
  seq: 41, from: 'student', via: 'Human', flags: [], text: 'unknown 能直接读 name 吗？'
}
export const dm = { conversation, place: { kind: 'Dm', handle: 'student' }, unread: 1, lines: [question] }
export const me = { scene: 'plaza', tile: { x: 5, y: 5 }, revision, mp: 60, hp: 99, body: { kind: 'Idle' } }
export const guide = { ...me, body: { kind: 'Wander' } }
export const door = { entrance: { x: 6, y: 5 }, destination: 'hall' }
export const view = { me, portals: [], nearby: [], circles: [], invites: [], chats: [] }

/** @param {Record<string,unknown>} [fields] */
export function look(fields = {}) {
  return decode('AgentView', { ...view, ...fields })
}
