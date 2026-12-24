import { useLayoutEffect, useRef, useState } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import type { ConnectionState } from '@/system/api/realtime/ConnectionState'
import { RepelAPI } from '@/apis/world/RepelAPI'
import type { RepelResult } from '@/objects/world/apiTypes/RepelResult'
import type { AvatarRevision } from '@/objects/world/AvatarRevision'
import { expireSession, getSessionVersion, isAccount } from '@/system/session/sessionStore'
import type { LiveWorld } from '../../objects/world/LiveWorld'
import { getLiveWorldSnap, invalidatePilot, useLiveWorld } from '../../stores/world/liveWorldStore'
import { reconcileMpFailure, recordSpend } from '../../stores/world/mpStore'
import { getWorldInfoSnap, useWorldInfo } from '../../stores/world/worldStore'
import type { CommandState } from '@/system/async/CommandState'
import { worldControl } from '../functions/control/worldControl'

export function canRepel(live: LiveWorld, target: AccountId, radius: number, nowMs: number): boolean {
  const control = worldControl(live, nowMs)
  const other = live.others.get(target)
  if (!control.canMove || !other || other.controller.kind !== 'Agent' ||
      target === live.accountId || other.scene !== control.avatar.scene) return false
  const tile = control.avatar.tile
  return Math.hypot(tile.x - other.tile.x, tile.y - other.tile.y) <= radius
}

// 凭证仅停留在同步发起阶段。等待回执时只需要授权引用和版本。
function beginRepel(target: AccountId, grant: ConnectionState, revision: AvatarRevision, version: number) {
  const rules = getWorldInfoSnap()?.rules
  const current = getLiveWorldSnap()
  const owner = current.accountId
  const sentAtMs = Date.now()
  if (!rules || !owner || !isAccount(owner, version) || current.connection !== grant ||
      !current.lease || current.gate.presence.revision !== revision ||
      !canRepel(current, target, rules.repelRadius, sentAtMs)) return null
  const response = new RepelAPI(current.lease, { expected: revision, target }).send()
  return { owner, sentAtMs, cost: rules.repelCost, response }
}

export function useRepel(target: AccountId, onClose: () => void, nowMs: number) {
  const [command, setCommand] = useState<CommandState<RepelResult>>({ kind: 'idle' })
  const lock = useRef<symbol | null>(null)
  const live = useLiveWorld()
  const rules = useWorldInfo()?.rules
  const version = getSessionVersion()
  const enabled = !!rules && canRepel(live, target, rules.repelRadius, nowMs)
  const grant = live.connection
  const revision = live.gate?.presence.revision
  useLayoutEffect(() => {
    lock.current = null
    setCommand({ kind: 'idle' })
  }, [version, grant, revision, target])

  async function repel() {
    if (lock.current || !enabled || !revision) return
    const pending = beginRepel(target, grant, revision, version)
    if (!pending) return
    const { owner, sentAtMs, cost, response } = pending
    const operation = Symbol()
    lock.current = operation
    setCommand({ kind: 'submitting' })
    const result = await response
    const latest = getLiveWorldSnap()
    if (!isAccount(owner, version) || operation !== lock.current || latest.accountId !== owner ||
        latest.connection !== grant || latest.gate?.presence.revision !== revision) return
    lock.current = null
    if (result.kind === 'failed') {
      if (expireSession(result.failure, owner, version)) return
      if (result.failure.kind === 'command' && result.failure.error.kind === 'Forbidden' &&
          result.failure.error.reason === 'pilot') {
        invalidatePilot(grant)
        return
      }
      reconcileMpFailure(result.failure, sentAtMs)
    } else {
      recordSpend(cost, sentAtMs)
      if (result.result.kind === 'ReturnedToAtlas') onClose()
    }
    setCommand(result)
  }

  return { enabled, repel, command }
}
