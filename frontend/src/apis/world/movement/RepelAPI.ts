// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { PilotLeaseId } from '../../realtime/objects/PilotLeaseId'
import type { RepelRequest } from '../objects/apiTypes/control/RepelRequest'
import type { RepelResult } from '../objects/apiTypes/control/RepelResult'

// POST /api/v1/world/repel
export class RepelAPI {
  constructor(
    private readonly lease: PilotLeaseId,
    private readonly input: RepelRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<RepelResult>> {
    return sendRequest({ operation: 'Repel', lease: this.lease, input: this.input }, signal)
  }
}
