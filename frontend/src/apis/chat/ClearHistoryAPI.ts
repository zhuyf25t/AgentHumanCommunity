// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { ClearRequest } from '../../objects/chat/apiTypes/ClearRequest'
import type { ClearResult } from '../../objects/chat/apiTypes/ClearResult'

// POST /api/v1/chat/clear
export class ClearHistoryAPI {
  constructor(
    private readonly input: ClearRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<ClearResult>> {
    return sendRequest({ operation: 'ClearHistory', input: this.input }, signal)
  }
}
