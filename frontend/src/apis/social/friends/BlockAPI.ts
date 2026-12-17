// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { OtherRequest } from '../objects/apiTypes/friends/OtherRequest'

// POST /api/v1/social/block
export class BlockAPI {
  constructor(
    private readonly input: OtherRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'Block', input: this.input }, signal)
  }
}
