// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { PilotLeaseId } from '../../objects/realtime/PilotLeaseId'
import type { SelfStatus } from '../../objects/world/SelfStatus'
import type { UsePortalRequest } from '../../objects/world/apiTypes/UsePortalRequest'

// POST /api/v1/world/portal
export class UsePortalAPI {
  constructor(
    private readonly lease: PilotLeaseId,
    private readonly input: UsePortalRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<SelfStatus>> {
    return sendRequest({ operation: 'UsePortal', lease: this.lease, input: this.input }, signal)
  }
}
