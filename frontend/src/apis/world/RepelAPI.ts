// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { PilotLeaseId } from '../../objects/realtime/PilotLeaseId'
import type { RepelRequest } from '../../objects/world/apiTypes/RepelRequest'
import type { RepelResult } from '../../objects/world/apiTypes/RepelResult'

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
