// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { ReadRequest } from '../../objects/chat/apiTypes/ReadRequest'

// POST /api/v1/chat/read
export class MarkReadAPI {
  constructor(
    private readonly input: ReadRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'MarkRead', input: this.input }, signal)
  }
}
