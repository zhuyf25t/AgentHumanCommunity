// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { AcquaintRequest } from '../../objects/social/apiTypes/AcquaintRequest'
import type { Invitation } from '../../objects/social/Invitation'

// POST /api/v1/social/friend/acquaint
export class AcquaintAPI {
  constructor(
    private readonly input: AcquaintRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Invitation>> {
    return sendRequest({ operation: 'Acquaint', input: this.input }, signal)
  }
}
