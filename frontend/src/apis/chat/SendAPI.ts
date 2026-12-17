// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { Message } from './objects/messages/Message'
import type { SendRequest } from './objects/apiTypes/SendRequest'

// POST /api/v1/chat/send
export class SendAPI {
  constructor(
    private readonly input: SendRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Message>> {
    return sendRequest({ operation: 'Send', input: this.input }, signal)
  }
}
