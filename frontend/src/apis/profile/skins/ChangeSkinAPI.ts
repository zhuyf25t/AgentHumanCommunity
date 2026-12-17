// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { ChangeSkinRequest } from '../objects/apiTypes/ChangeSkinRequest'
import type { PlayerCard } from '../objects/PlayerCard'

// PUT /api/v1/profile/card/skin
export class ChangeSkinAPI {
  constructor(
    private readonly input: ChangeSkinRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<PlayerCard>> {
    return sendRequest({ operation: 'ChangeSkin', input: this.input }, signal)
  }
}
