// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { CardProposal } from '../objects/owner/CardProposal'
import type { CardProposalRequest } from '../objects/apiTypes/owner/CardProposalRequest'

// POST /api/v1/agent/proposal
export class ProposeCardAPI {
  constructor(
    private readonly input: CardProposalRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<CardProposal>> {
    return sendRequest({ operation: 'ProposeCard', input: this.input }, signal)
  }
}
