// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Group } from '../objects/groups/Group'
import type { GroupRespondRequest } from '../objects/apiTypes/groups/GroupRespondRequest'

// POST /api/v1/social/group/respond
export class RespondGroupAPI {
  constructor(
    private readonly input: GroupRespondRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Group>> {
    return sendRequest({ operation: 'RespondGroup', input: this.input }, signal)
  }
}
