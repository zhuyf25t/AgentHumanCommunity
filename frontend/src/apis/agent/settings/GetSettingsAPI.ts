// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { StoredAgentSettings } from '../objects/settings/StoredAgentSettings'

// GET /api/v1/agent/settings
export class GetSettingsAPI {
  send(signal?: AbortSignal): Promise<Outcome<StoredAgentSettings>> {
    return sendRequest({ operation: 'GetSettings' }, signal)
  }
}
