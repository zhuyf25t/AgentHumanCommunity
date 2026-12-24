// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Actor } from '../../objects/identity/Actor'

// GET /api/v1/identity/me
export class GetMeAPI {
  send(signal?: AbortSignal): Promise<Outcome<Actor>> {
    return sendRequest({ operation: 'GetMe' }, signal)
  }
}
