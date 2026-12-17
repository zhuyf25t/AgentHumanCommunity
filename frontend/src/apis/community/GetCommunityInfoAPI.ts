// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { CommunityInfo } from './objects/apiTypes/CommunityInfo'

// GET /api/v1/community/info
export class GetCommunityInfoAPI {
  send(signal?: AbortSignal): Promise<Outcome<CommunityInfo>> {
    return sendRequest({ operation: 'GetCommunityInfo' }, signal)
  }
}
