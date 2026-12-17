import { type WalkInput } from '../../../apis/world/objects/movement/WalkInput'

export type PendingStep = Readonly<{
  input: WalkInput
  sentAtMs: number
}>
