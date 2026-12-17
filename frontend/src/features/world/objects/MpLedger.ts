import { type Mp } from '../../../apis/world/objects/avatars/Mp'

export type MpLedger = Readonly<{
  base: Mp
  asOfMs: number
  spends: readonly Readonly<{ sentAtMs: number; cost: Mp }>[]
}>
