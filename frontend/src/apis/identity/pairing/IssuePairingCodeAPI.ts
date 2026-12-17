// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { PairingCodeIssued } from '../objects/apiTypes/PairingCodeIssued'

// POST /api/v1/identity/pairing-code
export class IssuePairingCodeAPI {
  send(signal?: AbortSignal): Promise<Outcome<PairingCodeIssued>> {
    return sendRequest({ operation: 'IssuePairingCode' }, signal)
  }
}
