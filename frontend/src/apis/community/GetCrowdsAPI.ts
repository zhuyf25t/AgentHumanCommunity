// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { CrowdMap } from '../../objects/community/apiTypes/CrowdMap'

// GET /api/v1/community/crowds
export class GetCrowdsAPI {
  send(signal?: AbortSignal): Promise<Outcome<CrowdMap>> {
    return sendRequest({ operation: 'GetCrowds' }, signal)
  }
}
