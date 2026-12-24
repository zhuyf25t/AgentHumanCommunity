import { type WalkInput } from '@/objects/world/WalkInput'

export type PendingStep = Readonly<{
  input: WalkInput
  sentAtMs: number
}>
