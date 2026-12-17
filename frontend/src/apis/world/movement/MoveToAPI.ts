// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { MoveTicket } from '../objects/apiTypes/movement/MoveTicket'
import type { MoveToRequest } from '../objects/apiTypes/movement/MoveToRequest'
import type { PilotLeaseId } from '../../realtime/objects/PilotLeaseId'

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
