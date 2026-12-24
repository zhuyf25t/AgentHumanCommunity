// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { ConversationId } from '../../objects/chat/ConversationId'
import type { Message } from '../../objects/chat/Message'
import type { MessageSeq } from '../../objects/chat/MessageSeq'

// GET /api/v1/chat/history
export class GetHistoryAPI {
  constructor(
    private readonly input: { readonly conversation: ConversationId; readonly before?: MessageSeq; readonly limit?: number }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<readonly Message[]>> {
    return sendRequest({ operation: 'GetHistory', input: this.input }, signal)
  }
}
