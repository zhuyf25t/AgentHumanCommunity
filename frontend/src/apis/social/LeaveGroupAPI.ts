// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { LeaveGroupRequest } from '../../objects/social/apiTypes/LeaveGroupRequest'

// POST /api/v1/social/group/leave
export class LeaveGroupAPI {
  constructor(
    private readonly input: LeaveGroupRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'LeaveGroup', input: this.input }, signal)
  }
}
