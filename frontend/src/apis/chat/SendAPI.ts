// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Message } from '../../objects/chat/Message'
import type { SendRequest } from '../../objects/chat/apiTypes/SendRequest'

// POST /api/v1/chat/send
export class SendAPI {
  constructor(
    private readonly input: SendRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Message>> {
    return sendRequest({ operation: 'Send', input: this.input }, signal)
  }
}
