// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { AgentGate } from '../objects/control/AgentGate'
import type { LeaveWorldRequest } from '../objects/apiTypes/campus/LeaveWorldRequest'
import type { PilotLeaseId } from '../../realtime/objects/PilotLeaseId'

// POST /api/v1/world/leave
export class LeaveWorldAPI {
  constructor(
    private readonly lease: PilotLeaseId,
    private readonly input: LeaveWorldRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<AgentGate>> {
    return sendRequest({ operation: 'LeaveWorld', lease: this.lease, input: this.input }, signal)
  }
}
