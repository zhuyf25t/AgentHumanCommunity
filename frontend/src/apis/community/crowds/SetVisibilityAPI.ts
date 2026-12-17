// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Visibility } from '../objects/apiTypes/Visibility'

// PUT /api/v1/community/visibility
export class SetVisibilityAPI {
  constructor(
    private readonly input: Visibility
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Visibility>> {
    return sendRequest({ operation: 'SetVisibility', input: this.input }, signal)
  }
}
