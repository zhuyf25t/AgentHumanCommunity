// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Requests } from '../objects/apiTypes/requests/Requests'

// GET /api/v1/social/requests
export class GetRequestsAPI {
  send(signal?: AbortSignal): Promise<Outcome<Requests>> {
    return sendRequest({ operation: 'GetRequests' }, signal)
  }
}
