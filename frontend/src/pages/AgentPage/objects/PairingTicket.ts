import { type AccountId } from '../../../apis/identity/objects/AccountId'
import { type PairingCodeIssued } from '../../../apis/identity/objects/apiTypes/PairingCodeIssued'

export type PairingTicket =
  | { kind: "issued"; owner: AccountId; issued: PairingCodeIssued; wasPaired: boolean }
  | { kind: "expired"; owner: AccountId }
