// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { AccountId } from '../identity/objects/AccountId'
import type { PlayerCard } from './objects/PlayerCard'

// GET /api/v1/profile/card/{accountId}
export class GetCardAPI {
  constructor(
    private readonly input: { readonly accountId: AccountId }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<PlayerCard>> {
    return sendRequest({ operation: 'GetCard', input: this.input }, signal)
  }
}
