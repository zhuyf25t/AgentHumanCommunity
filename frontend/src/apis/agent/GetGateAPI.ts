// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { AgentGate } from '../world/objects/control/AgentGate'

// GET /api/v1/agent/gate
export class GetGateAPI {
  send(signal?: AbortSignal): Promise<Outcome<AgentGate>> {
    return sendRequest({ operation: 'GetGate' }, signal)
  }
}
