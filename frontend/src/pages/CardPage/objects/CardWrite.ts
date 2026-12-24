import { type CardProposalId } from '@/objects/agent/CardProposalId'
import { type CommandState } from '@/system/async/CommandState'

export type CardWrite =
  | { kind: "save"; state: CommandState<void> }
  | { kind: "decision"; id: CardProposalId; accept: boolean
      state: Exclude<CommandState<void>, { kind: "idle" }> }
