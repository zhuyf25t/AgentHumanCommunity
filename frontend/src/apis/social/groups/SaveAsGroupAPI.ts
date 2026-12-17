// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Group } from '../objects/groups/Group'
import type { SaveAsGroupRequest } from '../objects/apiTypes/groups/SaveAsGroupRequest'

// POST /api/v1/social/circle/save-as-group
export class SaveAsGroupAPI {
  constructor(
    private readonly input: SaveAsGroupRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Group>> {
    return sendRequest({ operation: 'SaveAsGroup', input: this.input }, signal)
  }
}
