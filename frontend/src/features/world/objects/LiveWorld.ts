import type {ConnectionState, Offline} from '../../../apis/realtime/ConnectionState'
import { type AccountId } from '../../../apis/identity/objects/AccountId'
import { type PilotLeaseId } from '../../../apis/realtime/objects/PilotLeaseId'
import { type AvatarView } from '../../../apis/world/objects/avatars/AvatarView'
import { type SelfStatus } from '../../../apis/world/objects/avatars/SelfStatus'
import { type AgentGate } from '../../../apis/world/objects/control/AgentGate'
import { type WalkSeq } from '../../../apis/world/objects/movement/WalkSeq'
import type { Tile } from '../../../apis/world/objects/Tile'

// connection 是一次授权的引用，不包含凭证。连接更换或重新授予后不得沿用。
type Spatial = {
  accountId: AccountId
  gate: AgentGate
  self: SelfStatus | null
  others: ReadonlyMap<AccountId, AvatarView>
}

type Snapshot<T> = T extends string | number | Tile ? T
  : T extends ReadonlyMap<infer K,infer V> ? ReadonlyMap<K,Snapshot<V>>
  : T extends readonly (infer V)[] ? readonly Snapshot<V>[]
  : T extends object ? {readonly [K in keyof T]: Snapshot<T[K]>} : T

export type LiveWorld = Snapshot<
  | {
      accountId: AccountId | null; connection: Offline
      gate: null; lease: null; self: null; resolvedThrough: null
      others: ReadonlyMap<AccountId, never>
    }
  | {
      accountId: AccountId
      connection: Extract<ConnectionState, {view: 'home'} | {role: 'Occupied'}>
      gate: AgentGate; lease: null; self: null; resolvedThrough: null
      others: ReadonlyMap<AccountId, never>
    }
  | (Spatial & {
      connection: Extract<ConnectionState, {view: 'world'; role: 'Monitor'}>
      lease: null; resolvedThrough: null
    })
  | (Spatial & {
      connection: Extract<ConnectionState, {role: 'Pilot'}>
      lease: PilotLeaseId; resolvedThrough: WalkSeq | null
    })
>
