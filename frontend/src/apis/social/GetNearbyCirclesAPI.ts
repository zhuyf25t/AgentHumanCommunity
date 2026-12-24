// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Circle } from '../../objects/social/Circle'

// GET /api/v1/social/circle/nearby
export class GetNearbyCirclesAPI {
  send(signal?: AbortSignal): Promise<Outcome<readonly Circle[]>> {
    return sendRequest({ operation: 'GetNearbyCircles' }, signal)
  }
}
