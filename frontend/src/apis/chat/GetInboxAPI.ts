// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../platform/http/Outcome'
import { sendRequest } from '../../platform/http/sendRequest'
import type { InboxEntry } from './objects/apiTypes/InboxEntry'

// GET /api/v1/chat/inbox
export class GetInboxAPI {
  send(signal?: AbortSignal): Promise<Outcome<readonly InboxEntry[]>> {
    return sendRequest({ operation: 'GetInbox' }, signal)
  }
}
