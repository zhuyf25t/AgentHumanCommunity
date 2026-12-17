// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'

// POST /api/v1/identity/agent/revoke
export class RevokeAgentAPI {
  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'RevokeAgent' }, signal)
  }
}
