// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Circle } from '../../objects/social/Circle'
import type { CircleMembershipRequest } from '../../objects/social/apiTypes/CircleMembershipRequest'

// POST /api/v1/social/circle/join
export class JoinCircleAPI {
  constructor(
    private readonly input: CircleMembershipRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Circle>> {
    return sendRequest({ operation: 'JoinCircle', input: this.input }, signal)
  }
}
