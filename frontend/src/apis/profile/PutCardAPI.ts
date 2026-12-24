// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { CardFaceChange } from '../../objects/profile/apiTypes/CardFaceChange'
import type { PlayerCard } from '../../objects/profile/PlayerCard'

// PUT /api/v1/profile/card
export class PutCardAPI {
  constructor(
    private readonly input: CardFaceChange
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<PlayerCard>> {
    return sendRequest({ operation: 'PutCard', input: this.input }, signal)
  }
}
