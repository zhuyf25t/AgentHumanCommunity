import {getSessionVersion, expireSession, isAccount, onSessionChange} from '../../../../app/session/sessionStore'
import {TeleportRequestSchema} from '../../../../apis/world/objects/apiTypes/movement/TeleportRequest'
import {TileSchema} from '../../../../apis/world/objects/Tile'
import {useLayoutEffect, useRef, useState} from 'react'
import {EnterWorldAPI} from '../../../../apis/world/campus/EnterWorldAPI'
import {LeaveWorldAPI} from '../../../../apis/world/campus/LeaveWorldAPI'
import {TeleportAPI} from '../../../../apis/world/movement/TeleportAPI'
import {UsePortalAPI} from '../../../../apis/world/campus/UsePortalAPI'
import {reconcileMpFailure} from '../../../../features/world/stores/mpStore'
import type {Outcome} from '../../../../platform/http/Outcome'
import type {LiveWorld} from '../../../../features/world/objects/LiveWorld'
import type {TravelSelection, TravelState, TravelTarget} from '../../objects/TravelState'
import {worldControl} from '../../functions/control/worldControl'
import {getLiveWorldSnap, invalidatePilot, subscribeLiveWorld} from '../../../../features/world/stores/liveWorldStore'
import { type PilotLeaseId } from '../../../../apis/realtime/objects/PilotLeaseId'

export type TravelController = {
  state: TravelState
  submit: (selection: TravelSelection, available: (live: LiveWorld) => boolean) => Promise<void>
}

export function selectTravel(live: LiveWorld, target: TravelTarget): TravelSelection | null {
  if (live.lease === null || !worldControl(live,Date.now()).canTravel) return null
  const selected: TravelTarget = target.kind === 'portal'
    ? {kind:'portal',entrance:TileSchema.parse(target.entrance)}
    : target.kind === 'teleport' ? {kind:'teleport',target:TileSchema.parse(target.target)}
    : target.kind === 'enter' ? {kind:'enter',zoneId:target.zoneId} : {kind:'leave'}
  return Object.freeze({target:Object.freeze(selected),grant:live.connection,expected:live.gate.presence.revision})
}

function current(selection: TravelSelection, live: LiveWorld) {
  return live.connection === selection.grant && live.gate?.presence.revision === selection.expected
}

export function travelLease(
  selection: TravelSelection, live: LiveWorld, nowMs: number
): PilotLeaseId | null {
  if (!current(selection,live) || live.lease === null) return null
  const control = worldControl(live,nowMs)
  if (!control.canTravel) return null
  const inside = live.gate.presence.scene !== undefined
  const t = selection.target
  if (t.kind === 'enter') return inside ? null : live.lease
  if (t.kind === 'leave') return inside ? live.lease : null
  if (!control.canMove) return null
  if (t.kind === 'portal') {
    const tile = control.avatar.tile
    if (Math.abs(tile.x-t.entrance.x) + Math.abs(tile.y-t.entrance.y) !== 1) return null
  }
  return live.lease
}

function request({expected,target}: TravelSelection, lease: PilotLeaseId): Promise<Outcome<unknown>> {
  switch (target.kind) {
    case 'enter': return new EnterWorldAPI(lease,{expected,zoneId:target.zoneId}).send()
    case 'leave': return new LeaveWorldAPI(lease,{expected}).send()
    case 'portal': return new UsePortalAPI(lease,{expected,entrance:target.entrance}).send()
    case 'teleport': return new TeleportAPI(lease,TeleportRequestSchema.parse({expected,target:target.target})).send()
    default: return target satisfies never
  }
}

export function travelBusy(state: TravelState): boolean {
  return state.kind === 'submitting' || state.kind === 'awaitingWorld'
}

// 请求凭据不进入选择状态。以同一对象标识发起动作，检查晚到的 HTTP 回执。
export function finishTravel(
  pending: TravelState,
  token: Extract<TravelState, {kind:'submitting'}>,
  live: LiveWorld,
  result: Outcome<unknown>
): TravelState | 'recheck' | 'ignore' {
  const {selection} = token
  if (pending !== token || !current(selection,live)) return 'ignore'
  if (result.kind === 'succeeded') return {kind:'awaitingWorld',selection}
  const f = result.failure
  const recheck = f.kind === 'transport' ? f.reason !== 'request'
    : (f.error.kind === 'Forbidden' && f.error.reason === 'pilot') ||
      (f.error.kind === 'Conflict' && f.error.reason === 'staleWorld')
  return recheck ? 'recheck' : {kind:'failed',selection,failure:f}
}

// 页面只创建一次。available 复核区容量、门表、地形和余额。
export function useTravel(): TravelController {
  const [state,setState] = useState<TravelState>({kind:'idle'})
  const lock = useRef<TravelState>(state)
  const mounted = useRef(false)
  function publish(next: TravelState) {
    lock.current = next
    setState(next)
  }
  useLayoutEffect(() => {
    mounted.current = true
    let session = getSessionVersion()
    const unbindSession = onSessionChange(() => {
      const next = getSessionVersion()
      if (session !== next && lock.current.kind !== 'idle') publish({kind:'idle'})
      session = next
    })
    const unbind = subscribeLiveWorld(() => {
      const active = lock.current
      if (active.kind !== 'idle' && !current(active.selection,getLiveWorldSnap())) publish({kind:'idle'})
    })
    return () => { mounted.current = false; unbindSession(); unbind(); lock.current = {kind:'idle'} }
  },[])
  useLayoutEffect(() => {
    if (state.kind !== 'awaitingWorld') return
    const timer = setTimeout(() => {
      if (lock.current === state && current(state.selection,getLiveWorldSnap())) invalidatePilot(state.selection.grant)
    },10_000)
    return () => clearTimeout(timer)
  },[state])
  async function submit(selection: TravelSelection, available: (live: LiveWorld) => boolean) {
    if (!mounted.current || travelBusy(lock.current)) return
    const live = getLiveWorldSnap()
    if (!current(selection,live) || !available(live)) return
    const lease = travelLease(selection,getLiveWorldSnap(),Date.now())
    if (!lease || travelBusy(lock.current)) return
    const token: TravelState = {kind:'submitting',selection}
    const version = getSessionVersion()
    const owner = live.accountId
    const self = live.self
    if (!owner || !isAccount(owner,version)) return
    const sentAtMs = Date.now()
    publish(token)
    const result = await request(selection,lease)
    if (owner && result.kind === 'failed' && result.failure.kind === 'command' &&
        result.failure.error.kind === 'Unauthenticated' && expireSession(result.failure,owner,version)) {
      if (lock.current === token) publish({kind:'idle'})
      return
    }
    if (!isAccount(owner,version)) return
    const latest = getLiveWorldSnap()
    const next = finishTravel(lock.current, token, latest, result)
    if (typeof next !== 'string' && next.kind === 'failed' && selection.target.kind === 'teleport' &&
        latest.self === self) reconcileMpFailure(next.failure, sentAtMs)
    if (next === 'recheck') invalidatePilot(selection.grant)
    else if (next !== 'ignore') publish(next)
  }
  return {state,submit}
}


