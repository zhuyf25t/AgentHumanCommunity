// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { GroupRequest } from '../objects/apiTypes/groups/GroupRequest'

// POST /api/v1/social/group/leave
export class LeaveGroupAPI {
  constructor(
    private readonly input: GroupRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'LeaveGroup', input: this.input }, signal)
  }
}
