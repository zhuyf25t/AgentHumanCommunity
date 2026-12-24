// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { AskAnswerRequest } from '../../objects/agent/apiTypes/AskAnswerRequest'

// POST /api/v1/agent/asks/answer
export class AnswerAskAPI {
  constructor(
    private readonly input: AskAnswerRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'AnswerAsk', input: this.input }, signal)
  }
}
