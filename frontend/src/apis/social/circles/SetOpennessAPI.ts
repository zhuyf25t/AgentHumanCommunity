// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Circle } from '../objects/circles/Circle'
import type { CircleOpennessRequest } from '../objects/apiTypes/circles/CircleOpennessRequest'

// POST /api/v1/social/circle/openness
export class SetOpennessAPI {
  constructor(
    private readonly input: CircleOpennessRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Circle>> {
    return sendRequest({ operation: 'SetOpenness', input: this.input }, signal)
  }
}
