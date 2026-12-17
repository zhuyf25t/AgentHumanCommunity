// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { PilotLeaseId } from '../../realtime/objects/PilotLeaseId'
import type { SelfStatus } from '../objects/avatars/SelfStatus'
import type { TeleportRequest } from '../objects/apiTypes/movement/TeleportRequest'

// POST /api/v1/world/teleport
export class TeleportAPI {
  constructor(
    private readonly lease: PilotLeaseId,
    private readonly input: TeleportRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<SelfStatus>> {
    return sendRequest({ operation: 'Teleport', lease: this.lease, input: this.input }, signal)
  }
}
