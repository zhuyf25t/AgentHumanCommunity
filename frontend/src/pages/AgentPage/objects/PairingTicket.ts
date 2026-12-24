import { type AccountId } from '@/objects/identity/AccountId'
import { type PairingCodeIssued } from '@/objects/identity/apiTypes/PairingCodeIssued'

export type PairingTicket =
  | { kind: "issued"; owner: AccountId; issued: PairingCodeIssued; wasPaired: boolean }
  | { kind: "expired"; owner: AccountId }
