// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { ConversationId } from './objects/ConversationId'
import type { Message } from './objects/messages/Message'
import type { MessageSeq } from './objects/MessageSeq'

// GET /api/v1/chat/history
export class GetHistoryAPI {
  constructor(
    private readonly input: { readonly conversation: ConversationId; readonly before?: MessageSeq; readonly limit?: number }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<readonly Message[]>> {
    return sendRequest({ operation: 'GetHistory', input: this.input }, signal)
  }
}
