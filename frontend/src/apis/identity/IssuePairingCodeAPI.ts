// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { PairingCodeIssued } from '../../objects/identity/apiTypes/PairingCodeIssued'

// POST /api/v1/identity/pairing-code
export class IssuePairingCodeAPI {
  send(signal?: AbortSignal): Promise<Outcome<PairingCodeIssued>> {
    return sendRequest({ operation: 'IssuePairingCode' }, signal)
  }
}
