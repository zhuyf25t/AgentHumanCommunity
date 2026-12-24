// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { GlobalLine } from '../../objects/community/GlobalLine'
import type { GlobalTextByJSON } from '../../objects/community/apiTypes/GlobalTextByJSON'

// POST /api/v1/community/chat
export class SayGlobalAPI {
  constructor(
    private readonly input: GlobalTextByJSON
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<GlobalLine>> {
    return sendRequest({ operation: 'SayGlobal', input: this.input }, signal)
  }
}
