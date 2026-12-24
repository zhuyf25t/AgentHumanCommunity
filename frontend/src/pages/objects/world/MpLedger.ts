import { type Mp } from '@/objects/world/Mp'

export type MpLedger = Readonly<{
  base: Mp
  asOfMs: number
  spends: readonly Readonly<{ sentAtMs: number; cost: Mp }>[]
}>
