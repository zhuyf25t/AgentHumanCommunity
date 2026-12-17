// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Invitation } from '../objects/invitations/Invitation'
import type { PromoteRequest } from '../objects/apiTypes/friends/PromoteRequest'

// POST /api/v1/social/friend/promote
export class PromoteAPI {
  constructor(
    private readonly input: PromoteRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Invitation>> {
    return sendRequest({ operation: 'Promote', input: this.input }, signal)
  }
}
