import { type GlobalLineId } from '@/objects/community/GlobalLineId'
import { type AccountId } from '@/objects/identity/AccountId'

export type ReportSelection =
  | { kind: "player"; account: AccountId; lineId?: never }
  | { kind: "line"; lineId: GlobalLineId; account?: never }
