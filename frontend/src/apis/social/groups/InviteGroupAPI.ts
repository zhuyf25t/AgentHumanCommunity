// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { GroupInviteRequest } from '../objects/apiTypes/groups/GroupInviteRequest'
import type { Invitation } from '../objects/invitations/Invitation'

// POST /api/v1/social/group/invite
export class InviteGroupAPI {
  constructor(
    private readonly input: GroupInviteRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Invitation>> {
    return sendRequest({ operation: 'InviteGroup', input: this.input }, signal)
  }
}
