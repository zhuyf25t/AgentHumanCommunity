// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { LanInfo } from '../../objects/system/apiTypes/LanInfo'

// GET /api/v1/lan/info
export class GetLanInfoAPI {
  send(signal?: AbortSignal): Promise<Outcome<LanInfo>> {
    return sendRequest({ operation: 'GetLanInfo' }, signal)
  }
}
