// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { CircleInviteRequest } from '../objects/apiTypes/circles/CircleInviteRequest'
import type { Invitation } from '../objects/invitations/Invitation'

// POST /api/v1/social/circle/invite
export class InviteCircleAPI {
  constructor(
    private readonly input: CircleInviteRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Invitation>> {
    return sendRequest({ operation: 'InviteCircle', input: this.input }, signal)
  }
}
