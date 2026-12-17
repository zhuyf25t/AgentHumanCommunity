// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { GlobalLine } from '../objects/global/GlobalLine'
import type { GlobalSay } from '../objects/apiTypes/GlobalSay'

// POST /api/v1/community/chat
export class SayGlobalAPI {
  constructor(
    private readonly input: GlobalSay
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<GlobalLine>> {
    return sendRequest({ operation: 'SayGlobal', input: this.input }, signal)
  }
}
