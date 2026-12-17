// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Relations } from '../objects/apiTypes/Relations'

// GET /api/v1/social/relations
export class GetRelationsAPI {
  send(signal?: AbortSignal): Promise<Outcome<Relations>> {
    return sendRequest({ operation: 'GetRelations' }, signal)
  }
}
