// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Relations } from '../objects/apiTypes/Relations'
import type { RespondRequest } from '../objects/apiTypes/friends/RespondRequest'

// POST /api/v1/social/friend/respond
export class RespondFriendAPI {
  constructor(
    private readonly input: RespondRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Relations>> {
    return sendRequest({ operation: 'RespondFriend', input: this.input }, signal)
  }
}
