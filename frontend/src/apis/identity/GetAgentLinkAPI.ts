// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { AgentLink } from '../../objects/identity/apiTypes/AgentLink'

// GET /api/v1/identity/agent
export class GetAgentLinkAPI {
  send(signal?: AbortSignal): Promise<Outcome<AgentLink>> {
    return sendRequest({ operation: 'GetAgentLink' }, signal)
  }
}
