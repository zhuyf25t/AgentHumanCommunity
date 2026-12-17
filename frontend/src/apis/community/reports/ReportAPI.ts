// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { ReportRequest } from '../objects/apiTypes/ReportRequest'

// POST /api/v1/community/report
export class ReportAPI {
  constructor(
    private readonly input: ReportRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<void>> {
    return sendRequest({ operation: 'Report', input: this.input }, signal)
  }
}
