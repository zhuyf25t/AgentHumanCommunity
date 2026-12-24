// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Group } from '../../objects/social/Group'
import type { GroupRespondRequest } from '../../objects/social/apiTypes/GroupRespondRequest'

// POST /api/v1/social/group/respond
export class RespondGroupAPI {
  constructor(
    private readonly input: GroupRespondRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Group>> {
    return sendRequest({ operation: 'RespondGroup', input: this.input }, signal)
  }
}
