import type { AgentLink } from "../../../apis/identity/objects/apiTypes/AgentLink"
import type { Timestamp } from "../../../apis/system/objects/Timestamp"
import type { PairingTicket } from "../objects/PairingTicket"

export function pairingStatus(link: AgentLink, ticket: PairingTicket | null,
  nowMs: number): "none" | "active" | "paired" | "expired" {
  if (!ticket) return "none"
  if (ticket.kind === "expired") return "expired"
  const expiry = Date.parse(ticket.issued.expiresAt)
  // Compare server times. The previous binding may date from the same millisecond as issuance.
  if (link.paired && (!ticket.wasPaired || Date.parse(link.pairedAt) > expiry - 1_800_000)) return "paired"
  return nowMs < expiry ? "active" : "expired"
}

export function countdownLabel(expiresAt: Timestamp, nowMs: number): string {
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - nowMs) / 1000))
  return String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0")
}
