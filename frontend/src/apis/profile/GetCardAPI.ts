// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { AccountId } from '../../objects/identity/AccountId'
import type { PlayerCard } from '../../objects/profile/PlayerCard'

// GET /api/v1/profile/card/{accountId}
export class GetCardAPI {
  constructor(
    private readonly input: { readonly accountId: AccountId }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<PlayerCard>> {
    return sendRequest({ operation: 'GetCard', input: this.input }, signal)
  }
}
