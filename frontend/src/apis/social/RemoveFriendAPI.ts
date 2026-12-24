// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { OtherRequest } from '../../objects/social/apiTypes/OtherRequest'

// POST /api/v1/social/friend/remove
export class RemoveFriendAPI {
  constructor(
    private readonly input: OtherRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'RemoveFriend', input: this.input }, signal)
  }
}
