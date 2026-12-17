import { type CardProposalId } from '../../../apis/agent/objects/owner/CardProposalId'
import { type CommandState } from '../../../platform/async/CommandState'

export type CardWrite =
  | { kind: "save"; state: CommandState<void> }
  | { kind: "decision"; id: CardProposalId; accept: boolean
      state: Exclude<CommandState<void>, { kind: "idle" }> }
