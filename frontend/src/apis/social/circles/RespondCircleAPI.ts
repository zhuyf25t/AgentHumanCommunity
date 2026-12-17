// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Circle } from '../objects/circles/Circle'
import type { CircleRespondRequest } from '../objects/apiTypes/circles/CircleRespondRequest'

// POST /api/v1/social/circle/respond
export class RespondCircleAPI {
  constructor(
    private readonly input: CircleRespondRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Circle>> {
    return sendRequest({ operation: 'RespondCircle', input: this.input }, signal)
  }
}
