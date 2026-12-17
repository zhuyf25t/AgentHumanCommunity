import { type GlobalEpoch } from '../../../apis/community/objects/global/GlobalEpoch'
import { type GlobalSeq } from '../../../apis/community/objects/global/GlobalLine'
import { type AccountId } from '../../../apis/identity/objects/AccountId'

export type ReportSelection =
  | { kind: "player"; account: AccountId; epoch?: never; seq?: never }
  | { kind: "line"; epoch: GlobalEpoch; seq: GlobalSeq; account?: never }
