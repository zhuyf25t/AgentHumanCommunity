import { vi } from 'vitest'
import { AccountSchema } from '@/objects/identity/Account'
import { PilotLeaseIdSchema } from '@/objects/realtime/PilotLeaseId'
import type { ClientFrame } from '@/objects/realtime/apiTypes/ClientFrame'
import type { ServerFrame } from '@/objects/realtime/apiTypes/ServerFrame'
import { WorldInfoSchema } from '@/objects/world/apiTypes/WorldInfo'
import { AgentGateSchema, type AgentGate } from '@/objects/world/AgentGate'
import { SelfStatusSchema } from '@/objects/world/SelfStatus'
import { MapMetaSchema } from '@/objects/world/MapMeta'
import { SceneIdSchema } from '@/objects/world/SceneId'
import { TileSchema } from '@/objects/world/Tile'
import { AvatarRevisionSchema } from '@/objects/world/AvatarRevision'
import { getSessionVersion, setSession } from '@/system/session/sessionStore'
import { bindLiveWorld, getLiveWorldSnap, senderFor } from '@/pages/stores/world/liveWorldStore'
import { setWorldInfo } from '@/pages/stores/world/worldStore'
import type { TerrainGrid } from '@/pages/WorldPage/objects/map/TerrainGrid'
import { fixtures } from '../../apis/samples'

export const account = AccountSchema.parse(fixtures.account)
export const revision = AvatarRevisionSchema.parse(fixtures.revision)
export const nextRevision = AvatarRevisionSchema.parse('c'.repeat(32))
export const lease = PilotLeaseIdSchema.parse(fixtures.c)
export const nextLease = PilotLeaseIdSchema.parse(fixtures.b)
export const room = SceneIdSchema.parse('reading-room')
const map = MapMetaSchema.parse(fixtures.map)
export const info = WorldInfoSchema.parse({
  ...fixtures.info, maps: [map, { ...map, scene: room }],
  rules: { ...fixtures.rules, mpMax: 100, mpRegenPerSec: 4, walkSpeedTilesPerSec: 4,
    teleportBaseCost: 20, teleportMaxCost: 60, teleportCostPerTile: 0.1 }
})
export const grid: TerrainGrid = {
  ...map, release: info.release,
  cells: Array.from({ length: map.width * map.height }, () => 'Walkable'),
  portals: new Map([[5 * map.width + 4, room]])
}
export const rules = info.rules
export const tile = (x: number, y: number) => TileSchema.parse({ x, y })
export const gate = AgentGateSchema.parse({
  presence: { delegation: 'Human', scene: grid.scene, revision, worldPages: 1 },
  blockers: ['AgentOffline', 'HumanControl']
})
export const self = SelfStatusSchema.parse({ ...fixtures.self, avatar: { ...fixtures.avatar, tile: tile(5, 5) }, mp: 98 })

export function signIn() {
  setSession({ kind: 'signedIn', actor: { account, via: 'Human' } })
}

export function connect(initial: AgentGate = gate) {
  signIn()
  setWorldInfo(info)
  const frames: ClientFrame[] = []
  const reconnect = vi.fn()
  const send = vi.fn((frame: ClientFrame) => { frames.push(frame); return true })
  let frame: (message: ServerFrame) => void = () => { throw new Error('未连接') }
  const disconnect = bindLiveWorld({
    accountId: account.id, view: 'world', session: getSessionVersion(), beforeRetry: async () => true
  }, options => {
    frame = options.onFrame
    options.onState({ kind: 'connecting', attempt: 0 })
    return { view: 'world', reconnect, close: vi.fn(), send }
  })
  frame({ kind: 'Welcome', role: 'Pilot', lease, gate: initial, info })
  frame({ kind: 'Status', revision, self })
  const sender = senderFor(getLiveWorldSnap().connection)
  return { frame, reconnect, send, frames, sender, disconnect }
}
