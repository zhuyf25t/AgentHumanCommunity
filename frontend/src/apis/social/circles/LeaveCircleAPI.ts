// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { CircleRequest } from '../objects/apiTypes/circles/CircleRequest'

// POST /api/v1/social/circle/leave
export class LeaveCircleAPI {
  constructor(
    private readonly input: CircleRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'LeaveCircle', input: this.input }, signal)
  }
}
