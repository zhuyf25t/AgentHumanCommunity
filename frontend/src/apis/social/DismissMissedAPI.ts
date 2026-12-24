// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { DismissMissedRequest } from '../../objects/social/apiTypes/DismissMissedRequest'

// POST /api/v1/social/requests/dismiss-missed
export class DismissMissedAPI {
  constructor(
    private readonly input: DismissMissedRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'DismissMissed', input: this.input }, signal)
  }
}
