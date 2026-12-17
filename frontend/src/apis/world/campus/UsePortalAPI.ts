// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { PilotLeaseId } from '../../realtime/objects/PilotLeaseId'
import type { SelfStatus } from '../objects/avatars/SelfStatus'
import type { UsePortalRequest } from '../objects/apiTypes/campus/UsePortalRequest'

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
