// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { CardProposal } from '../objects/owner/CardProposal'

// GET /api/v1/agent/proposals
export class GetProposalsAPI {
  send(signal?: AbortSignal): Promise<Outcome<readonly CardProposal[]>> {
    return sendRequest({ operation: 'GetProposals' }, signal)
  }
}
