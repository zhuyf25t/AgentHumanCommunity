import { type GlobalLineId } from '@/objects/community/GlobalLineId'
import { type GlobalLine } from '@/objects/community/GlobalLine'
import { type GlobalSpeechGate } from '@/objects/community/GlobalSpeechGate'

export type GlobalFeed = {
  after: GlobalLineId | null
  lines: readonly GlobalLine[]
  gate: GlobalSpeechGate
  reported: ReadonlySet<GlobalLineId>
}
