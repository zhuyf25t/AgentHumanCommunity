// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { OwnerAsk } from '../../objects/agent/OwnerAsk'

// GET /api/v1/agent/asks
export class GetAsksAPI {
  send(signal?: AbortSignal): Promise<Outcome<readonly OwnerAsk[]>> {
    return sendRequest({ operation: 'GetAsks' }, signal)
  }
}
