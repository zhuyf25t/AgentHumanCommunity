// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { AtlasSnapshot } from '../../objects/world/apiTypes/AtlasSnapshot'

// GET /api/v1/world/atlas
export class GetAtlasAPI {
  send(signal?: AbortSignal): Promise<Outcome<AtlasSnapshot>> {
    return sendRequest({ operation: 'GetAtlas' }, signal)
  }
}
