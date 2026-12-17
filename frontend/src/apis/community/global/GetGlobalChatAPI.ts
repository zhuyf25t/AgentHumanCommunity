// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { GlobalChatPage } from '../objects/apiTypes/GlobalChatPage'
import type { GlobalEpoch } from '../objects/global/GlobalEpoch'
import type { GlobalSeq } from '../objects/global/GlobalLine'

// GET /api/v1/community/chat
export class GetGlobalChatAPI {
  constructor(
    private readonly input: { readonly after?: 0 | GlobalSeq; readonly epoch?: GlobalEpoch }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<GlobalChatPage>> {
    return sendRequest({ operation: 'GetGlobalChat', input: this.input }, signal)
  }
}
