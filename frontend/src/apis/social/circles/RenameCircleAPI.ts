// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Circle } from '../objects/circles/Circle'
import type { CircleRenameRequest } from '../objects/apiTypes/circles/CircleRenameRequest'

// POST /api/v1/social/circle/rename
export class RenameCircleAPI {
  constructor(
    private readonly input: CircleRenameRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Circle>> {
    return sendRequest({ operation: 'RenameCircle', input: this.input }, signal)
  }
}
