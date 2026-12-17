import type { ConversationId } from "../../../apis/chat/objects/ConversationId"
import type { AccountId } from "../../../apis/identity/objects/AccountId"
import type { Relations } from "../../../apis/social/objects/apiTypes/Relations"
import type { Invitation } from "../../../apis/social/objects/invitations/Invitation"

export function directoryRelation(
  relations: Relations | null, me: AccountId, other: AccountId, nowMs: number
): {
  tag: "self" | "blocked" | "incoming" | "permanent" | "temporary" | "outgoing" | null
  chat: ConversationId | null
} {
  if (me === other) return { tag: "self", chat: null }
  if (!relations) return { tag: null, chat: null }
  if (relations.blocked.includes(other)) return { tag: "blocked", chat: null }

  function personal(invitation: Invitation) {
    return (invitation.subject.kind === "Acquaint" || invitation.subject.kind === "Promote") &&
      (!invitation.expiresAt || Date.parse(invitation.expiresAt) > nowMs)
  }
  const friend = relations.friends.find(f => f.other === other &&
    (f.tier.kind === "Permanent" || Date.parse(f.tier.expiresAt) > nowMs))
  const incoming = relations.incoming.some(i => i.from === other && i.to === me && personal(i))
  const outgoing = relations.outgoing.some(i => i.to === other && i.from === me && personal(i))
  return {
    tag: incoming ? "incoming" : friend ? (friend.tier.kind === "Permanent" ? "permanent" : "temporary")
      : outgoing ? "outgoing" : null,
    chat: friend?.conversation ?? null
  }
}
