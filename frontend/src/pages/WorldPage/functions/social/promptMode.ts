import type { Invitation } from '../../../../apis/social/objects/invitations/Invitation'
import { invitationKey, inviteExpiryMs, pendingInvites } from '../../../../features/social/functions/invitation'
import type { PromptState } from '../../objects/PromptState'

function candidates(items: readonly Invitation[], nowMs: number) {
  return pendingInvites(items, nowMs)
    .filter(i => i.subject.kind !== 'ToGroup')
    .sort((a, b) => inviteExpiryMs(a) - inviteExpiryMs(b))
}

export function advancePrompts(previous: PromptState, items: readonly Invitation[], nowMs: number): PromptState {
  const keys = new Set(candidates(items, nowMs).map(invitationKey))
  const snoozed = new Set([...previous.snoozed].filter(key => keys.has(key)))
  const arrived = new Map<string, number>()
  for (const key of keys) {
    if (!snoozed.has(key)) arrived.set(key, previous.arrived.get(key) ?? nowMs)
  }

  // 只收起首条开始展示时已经在等待的请求。后到的请求另计 60 秒。
  const prior = previous.head
  if (prior && prior.key === arrived.keys().next().value && nowMs - prior.since >= 60_000) {
    for (const [key, at] of arrived) {
      if (at <= prior.since) {
        snoozed.add(key)
        arrived.delete(key)
      }
    }
  }
  const first = arrived.keys().next().value
  const head = first === undefined ? null : prior?.key === first ? prior : { key: first, since: nowMs }
  return { arrived, head, snoozed: new Set([...snoozed].slice(-200)) }
}

export function promptMode(state: PromptState, items: readonly Invitation[], nowMs: number):
  | { kind: 'none' }
  | { kind: 'single'; invite: Invitation }
  | { kind: 'burst'; count: number; keys: readonly string[] } {
  const visible = candidates(items, nowMs).filter(i => !state.snoozed.has(invitationKey(i)))
  const [invite] = visible
  if (!invite) return { kind: 'none' }
  const keys = visible.map(invitationKey).filter(key => {
    const at = state.arrived.get(key)
    return at !== undefined && nowMs - at < 5_000
  })
  return keys.length >= 2 ? { kind: 'burst', count: keys.length, keys } : { kind: 'single', invite }
}
