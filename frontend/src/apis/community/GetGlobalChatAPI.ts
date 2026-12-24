// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { GlobalChatPage } from '../../objects/community/apiTypes/GlobalChatPage'
import type { GlobalLineId } from '../../objects/community/GlobalLineId'

// GET /api/v1/community/chat
export class GetGlobalChatAPI {
  constructor(
    private readonly input: { readonly after?: GlobalLineId }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<GlobalChatPage>> {
    return sendRequest({ operation: 'GetGlobalChat', input: this.input }, signal)
  }
}
