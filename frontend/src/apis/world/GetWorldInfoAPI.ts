// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { WorldInfo } from '../../objects/world/apiTypes/WorldInfo'

// GET /api/v1/world/info
export class GetWorldInfoAPI {
  send(signal?: AbortSignal): Promise<Outcome<WorldInfo>> {
    return sendRequest({ operation: 'GetWorldInfo' }, signal)
  }
}
