import { type GlobalEpoch } from '../../../../apis/community/objects/global/GlobalEpoch'
import { type GlobalLine, type GlobalSeq } from '../../../../apis/community/objects/global/GlobalLine'
import { type GlobalSpeechGate } from '../../../../apis/community/objects/global/GlobalSpeechGate'

export type GlobalFeed = {
  epoch: GlobalEpoch
  after: 0 | GlobalSeq
  lines: readonly GlobalLine[]
  gate: GlobalSpeechGate
  reported: ReadonlySet<GlobalSeq>
}
