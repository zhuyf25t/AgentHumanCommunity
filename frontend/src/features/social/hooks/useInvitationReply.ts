import { create } from 'zustand'
import type { Relations } from '../../../apis/social/objects/apiTypes/Relations'
import type { Invitation } from '../../../apis/social/objects/invitations/Invitation'
import type { Circle } from '../../../apis/social/objects/circles/Circle'
import type { Group } from '../../../apis/social/objects/groups/Group'
import { RespondFriendAPI } from '../../../apis/social/friends/RespondFriendAPI'
import { RespondCircleAPI } from '../../../apis/social/circles/RespondCircleAPI'
import { RespondGroupAPI } from '../../../apis/social/groups/RespondGroupAPI'
import { expireSession, getSessionVersion, isAccount } from '../../../app/session/sessionStore'
import type { Outcome } from '../../../platform/http/Outcome'
import { retryThrottled } from '../../../platform/http/retryThrottled'
import { getSocialSnap, updateSocial } from '../socialStore'
import { invitationKey, inviteExpiryMs } from '../functions/invitation'

const usePending = create<ReadonlySet<string>>(() => new Set())

function submit({ subject, from }: Invitation, accept: boolean): Promise<Outcome<Relations | Circle | Group>> {
  switch (subject.kind) {
    case 'Acquaint':
    case 'Promote': return new RespondFriendAPI({ from, subject, accept }).send()
    case 'ToCircle': return new RespondCircleAPI({ circle: subject.circle, accept }).send()
    case 'ToGroup': return new RespondGroupAPI({ group: subject.group, accept }).send()
  }
}

export function useInvitationReply(refresh: () => void): {
  pending: (invite: Invitation) => boolean
  reply: (invite: Invitation, accept: boolean) => Promise<Outcome<Relations | Circle | Group> | null>
} {
  const version = getSessionVersion()
  const inFlight = usePending()
  const keyOf = (invite: Invitation) => version + '/' + invitationKey(invite)
  async function reply(invite: Invitation, accept: boolean): Promise<Outcome<Relations | Circle | Group> | null> {
    const { to } = invite
    const key = keyOf(invite)
    const { relations } = getSocialSnap()
    if (!isAccount(to, version) || inviteExpiryMs(invite) <= Date.now() || usePending.getState().has(key) ||
        relations.kind !== 'ready' || !relations.data.incoming.some(item => keyOf(item) === key)) return null

    usePending.setState(old => new Set(old).add(key), true)
    try {
      // 「全部忽略」会接连回应二十条，限流是常态。
      const outcome = await retryThrottled(() => submit(invite, accept),
        () => isAccount(to, version) && inviteExpiryMs(invite) > Date.now())
      if (!isAccount(to, version)) return null
      if (outcome.kind === 'failed' && expireSession(outcome.failure, to, version)) return null
      if (outcome.kind === 'succeeded' ||
          (outcome.failure.kind === 'command' && outcome.failure.error.kind === 'NotFound')) {
        // 响应中的关系可能早于另一条推送。只移除点击时的那一次，等下一轮确认成员资格。
        updateSocial(state => {
          const relation = state.relations
          return {
            ...state, revision: state.revision + 1,
            relations: relation.kind !== 'ready' ? relation : {
              kind: 'ready', data: {
                ...relation.data, incoming: relation.data.incoming.filter(item => keyOf(item) !== key)
              }
            }
          }
        })
        refresh()
      }
      return outcome
    } finally {
      usePending.setState(old => {
        const next = new Set(old)
        next.delete(key)
        return next
      }, true)
    }
  }
  return { pending: invite => inFlight.has(keyOf(invite)), reply }
}
