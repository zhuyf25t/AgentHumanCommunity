import { useMemo, useReducer } from 'react'
import type { AccountId } from '../../../apis/identity/objects/AccountId'
import { AcquaintAPI } from '../../../apis/social/friends/AcquaintAPI'
import type { Invitation } from '../../../apis/social/objects/invitations/Invitation'
import type { CommandError } from '../../../apis/system/objects/CommandError'
import { expireSession, getSessionVersion, isAccount, useSession } from '../../../app/session/sessionStore'
import type { CommandState } from '../../../platform/async/CommandState'
import { parseDraft } from '../../chat/functions/messageText'
import { getLiveWorldSnap } from '../../world/stores/liveWorldStore'
import { reconcileMpFailure, recordSpend } from '../../world/stores/mpStore'
import { getWorldInfoSnap } from '../../world/stores/worldStore'
import { beginAcquaint, finishAcquaint } from '../acquaintAttempts'
import { codePoints } from '../functions/socialText'
import { inviteExpiryMs } from '../functions/invitation'
import { getSocialSnap, updateSocial } from '../socialStore'

export function useAcquaint(refresh: () => void): {
  status: (to: AccountId) => CommandState<Invitation>
  greet: (to: AccountId, opening?: string) => Promise<void>
} {
  const session = useSession()
  const owner = session.kind === 'signedIn' ? session.actor.account.id : null
  const version = getSessionVersion()
  const states = useMemo(() => new Map<AccountId, CommandState<Invitation>>(), [owner, version])
  const [, redraw] = useReducer((value: number) => value + 1, 0)

  async function greet(to: AccountId, raw = ''): Promise<void> {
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
    const text = raw.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')
    const opening = text.length ? parseDraft(text) : undefined
    if (opening === null || opening && codePoints(opening) > 200) {
      return reject({ kind: 'Invalid', field: 'opening', reason: 'invalid' })
    }

    let attempt: ReturnType<typeof beginAcquaint>
    try {
      attempt = beginAcquaint(opening === undefined ? { to } : { to, opening }, {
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
