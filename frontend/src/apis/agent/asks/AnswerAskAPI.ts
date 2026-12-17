// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { AskAnswerRequest } from '../objects/apiTypes/owner/AskAnswerRequest'

// POST /api/v1/agent/asks/answer
export class AnswerAskAPI {
  constructor(
    private readonly input: AskAnswerRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'AnswerAsk', input: this.input }, signal)
  }
}
