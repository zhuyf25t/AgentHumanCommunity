// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { CardProposalDecision } from '../objects/apiTypes/owner/CardProposalDecision'

// POST /api/v1/agent/proposals/decide
export class DecideProposalAPI {
  constructor(
    private readonly input: CardProposalDecision
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'DecideProposal', input: this.input }, signal)
  }
}
