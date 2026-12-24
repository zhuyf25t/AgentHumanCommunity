// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { MoveTicket } from '../../objects/world/apiTypes/MoveTicket'
import type { MoveToRequest } from '../../objects/world/apiTypes/MoveToRequest'
import type { PilotLeaseId } from '../../objects/realtime/PilotLeaseId'

// POST /api/v1/world/move-to
export class MoveToAPI {
  constructor(
    private readonly lease: PilotLeaseId,
    private readonly input: MoveToRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<MoveTicket>> {
    return sendRequest({ operation: 'MoveTo', lease: this.lease, input: this.input }, signal)
  }
}
