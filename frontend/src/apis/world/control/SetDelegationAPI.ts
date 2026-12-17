// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { AgentGate } from '../objects/control/AgentGate'
import type { DelegationRequest } from '../objects/apiTypes/control/DelegationRequest'

// POST /api/v1/world/delegation
export class SetDelegationAPI {
  constructor(
    private readonly input: DelegationRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<AgentGate>> {
    return sendRequest({ operation: 'SetDelegation', input: this.input }, signal)
  }
}
