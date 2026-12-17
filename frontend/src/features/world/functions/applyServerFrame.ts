import type {Offline} from '../../../apis/realtime/ConnectionState'
import type {LiveWorld} from '../objects/LiveWorld'
import { type AccountId } from '../../../apis/identity/objects/AccountId'
import { type ServerFrame } from '../../../apis/realtime/objects/apiTypes/ServerFrame'
import { type AvatarView } from '../../../apis/world/objects/avatars/AvatarView'
import { type AgentGate } from '../../../apis/world/objects/control/AgentGate'

type Grants = Extract<ServerFrame, {kind:'Welcome' | 'RoleChanged'}>

// Object.freeze(Map) 仍允许 set 和 clear。内部表无其他写入者，只公开读取接口。
function rosterView<T>(data: Map<AccountId,T>): ReadonlyMap<AccountId,T> {
  const view: ReadonlyMap<AccountId,T> = {
    size: data.size,
    get: key => data.get(key),
    has: key => data.has(key),
    entries: () => data.entries(),
    keys: () => data.keys(),
    values: () => data.values(),
    [Symbol.iterator]: () => data.entries(),
    forEach: (visit, receiver?: unknown) => {
      for (const [key, value] of data) visit.call(receiver, value, key, view)
    }
  }
  return Object.freeze(view)
}

const empty = rosterView(new Map<AccountId, never>())

export function disconnected(accountId: AccountId | null, connection: Offline): LiveWorld {
  return Object.freeze({accountId, connection:Object.freeze(connection), gate: null, lease: null, self: null,
    resolvedThrough: null, others: empty})
}

function granted(accountId: AccountId, view: 'home'|'world', gate: AgentGate, frame: Grants): LiveWorld {
  const initial = {accountId, gate, self:null, others:empty, resolvedThrough:null}
  if (view === 'home') {
    if (frame.role !== 'Monitor') return disconnected(accountId, {kind:'stopped',reason:'protocol'})
    return {...initial, connection:{kind:'live',view,role:'Monitor'},lease:null}
  }
  switch (frame.role) {
    case 'Pilot': return {...initial,connection:{kind:'live',view,role:'Pilot'},lease:frame.lease}
    case 'Monitor': return {...initial,connection:{kind:'live',view,role:'Monitor'},lease:null}
    case 'Occupied': return {...initial,connection:{kind:'live',view,role:'Occupied'},lease:null}
  }
}

function sameAvatar(a: AvatarView | undefined, b: AvatarView): boolean {
  return a !== undefined && a.scene === b.scene && a.facing === b.facing &&
    a.tile.x === b.tile.x && a.tile.y === b.tile.y &&
    a.controller.kind === b.controller.kind &&
    (a.controller.kind !== 'Agent' || (b.controller.kind === 'Agent' && a.controller.hp === b.controller.hp))
}

// 只有当前实例的解码帧可进入此函数。初次握手由调用方传入页面用途。
export function applyServerFrame(
  state: LiveWorld, frame: ServerFrame, view: 'home'|'world'
): LiveWorld {
  if (state.accountId === null) return state
  if (frame.kind === 'Welcome') {
    if (state.connection.kind !== 'connecting') {
      return disconnected(state.accountId, {kind:'stopped',reason:'protocol'})
    }
    return granted(state.accountId, view, frame.gate, frame)
  }
  if (!state.gate || state.connection.view !== view) return state
  const old = state.gate.presence
  switch (frame.kind) {
    case 'Relay':
    case 'CampusChanged': return state
    case 'RoleChanged': return granted(state.accountId, view, state.gate, frame)
    case 'GateChanged': {
      const {gate} = frame
      if (gate.presence.revision === old.revision) {
        // 位置切换必须更换版本，不能让旧版的操控授权跟到新场景。
        if (gate.presence.scene !== old.scene) {
          return disconnected(state.accountId, {kind:'lost',retryInMs:1000})
        }
        return {...state, gate}
      }
      return {...state, gate, self:null, others:empty, resolvedThrough:null}
    }
    case 'Status':
    case 'Roster': {
      if (!isSpatial(state) || !old.scene || frame.revision !== old.revision) return state
      if (frame.kind === 'Roster') {
        const others = new Map<AccountId,AvatarView>()
        let same = state.others.size === frame.avatars.length
        for (const avatar of frame.avatars) {
          if (avatar.scene !== old.scene || avatar.accountId === state.accountId ||
              others.has(avatar.accountId)) return state
          if (!sameAvatar(state.others.get(avatar.accountId),avatar)) same = false
          others.set(avatar.accountId,avatar)
        }
        return same ? state : {...state, others:rosterView(others)}
      }
      const {self,resolvedThrough:through} = frame
      if (self.avatar.accountId !== state.accountId || self.avatar.scene !== old.scene) return state
      if (state.lease === null) return through === undefined ? {...state,self} : state
      if (through !== undefined && state.resolvedThrough !== null && through < state.resolvedThrough) return state
      return {...state, self, resolvedThrough:through ?? state.resolvedThrough}
    }
    default: return frame satisfies never
  }
}

function isSpatial(state: LiveWorld): state is Extract<LiveWorld,
  {connection:{view:'world';role:'Pilot'|'Monitor'}}> {
  const c = state.connection
  return c.kind === 'live' && c.view === 'world' && c.role !== 'Occupied'
}

export function hasManualControl(state: LiveWorld, nowMs: number): boolean {
  if (state.lease === null) return false
  const p = state.gate.presence
  return p.delegation === 'Human' || (p.manualUntil !== undefined && nowMs < Date.parse(p.manualUntil))
}

export function movingAvatar(state: LiveWorld, nowMs: number) {
  const a = state.self?.avatar
  if (!a || !hasManualControl(state,nowMs) || a.accountId !== state.accountId ||
      state.gate?.presence.scene !== a.scene || a.controller.kind !== 'Human') return null
  return {...a,controller:a.controller}
}
