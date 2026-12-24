import { useMemo, useReducer } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import { AcquaintAPI } from '@/apis/social/AcquaintAPI'
import type { Invitation } from '@/objects/social/Invitation'
import type { CommandError } from '@/objects/system/CommandError'
import { expireSession, getSessionVersion, isAccount, useSession } from '@/system/session/sessionStore'
import type { CommandState } from '@/system/async/CommandState'
import { getLiveWorldSnap } from '../../stores/world/liveWorldStore'
import { reconcileMpFailure, recordSpend } from '../../stores/world/mpStore'
import { getWorldInfoSnap } from '../../stores/world/worldStore'
import { beginAcquaint, finishAcquaint } from '../../stores/social/acquaintAttempts'
import { inviteExpiryMs } from '../../functions/social/invitation'
import { getSocialSnap, updateSocial } from '../../stores/social/socialStore'

export function useAcquaint(refresh: () => void): {
  status: (to: AccountId) => CommandState<Invitation>
  greet: (to: AccountId) => Promise<void>
} {
  const session = useSession()
  const owner = session.kind === 'signedIn' ? session.actor.account.id : null
  const version = getSessionVersion()
  const states = useMemo(() => new Map<AccountId, CommandState<Invitation>>(), [owner, version])
  const [, redraw] = useReducer((value: number) => value + 1, 0)

  async function greet(to: AccountId): Promise<void> {
    if (!owner || !isAccount(owner, version) || states.get(to)?.kind === 'submitting') return
    function show(state: CommandState<Invitation>) {
      states.set(to, state)
      redraw()
    }
    function reject(error: CommandError) {
      show({ kind: 'failed', failure: { kind: 'command', error } })
    }
    const { relations } = getSocialSnap()
    const live = getLiveWorldSnap()
    const rules = getWorldInfoSnap()?.rules
    const now = Date.now()
    if (owner === to) return reject({ kind: 'Invalid', field: 'to', reason: 'self' })
    if (relations.kind !== 'ready') return reject({ kind: 'Conflict', reason: 'staleWorld' })
    if (relations.data.blocked.includes(to)) return reject({ kind: 'Forbidden', reason: 'blocked' })
    if (relations.data.friends.some(f => f.other === to &&
        (f.tier.kind === 'Permanent' || Date.parse(f.tier.expiresAt) > now))) {
      return reject({ kind: 'Conflict', reason: 'alreadyFriends' })
    }
    if (relations.data.outgoing.some(item => item.to === to &&
        item.subject.kind === 'Acquaint' && inviteExpiryMs(item) > now)) {
      return reject({ kind: 'Conflict', reason: 'invitationPending' })
    }
    if (!rules || live.accountId !== owner || !live.gate?.presence.scene) {
      return reject({ kind: 'Conflict', reason: 'notInWorld' })
    }
    const until = live.self?.socialCooldownUntil
    if (until && Date.parse(until) > now) return reject({ kind: 'Cooldown', until })

    let attempt: ReturnType<typeof beginAcquaint>
    try {
      attempt = beginAcquaint(to, {
        version, sentAt: now, connection: live.connection,
        revision: live.gate.presence.revision, cost: rules.acquaintCost
      })
    } catch {
      show({ kind: 'failed', failure: { kind: 'transport', reason: 'request', message: '浏览器缺少安全随机源' } })
      return
    }
    if (!attempt) return
    let uncertain = false
    show({ kind: 'submitting' })
    try {
      const result = await new AcquaintAPI(attempt.input).send()
      if (!isAccount(owner, version)) return
      const current = getLiveWorldSnap()
      const samePresence = current.accountId === owner && current.connection === attempt.connection &&
        current.gate?.presence.revision === attempt.revision
      if (result.kind === 'failed') {
        if (expireSession(result.failure, owner, version)) return
        uncertain = result.failure.kind === 'transport' && result.failure.reason !== 'request'
        if (samePresence) reconcileMpFailure(result.failure, attempt.sentAt)
      } else {
        if (samePresence) recordSpend(attempt.cost, attempt.sentAt)
        updateSocial(state => ({ ...state, revision: state.revision + 1 }))
        refresh()
      }
      show(result)
    } finally {
      finishAcquaint(attempt, uncertain)
    }
  }
  return { status: to => states.get(to) ?? { kind: 'idle' }, greet }
}
