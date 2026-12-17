// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Skin } from '../objects/skins/Skin'

// GET /api/v1/profile/skins
export class ListSkinsAPI {
  send(signal?: AbortSignal): Promise<Outcome<readonly Skin[]>> {
    return sendRequest({ operation: 'ListSkins' }, signal)
  }
}
