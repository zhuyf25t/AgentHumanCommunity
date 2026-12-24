// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { Actor } from '../../objects/identity/Actor'
import type { RegisterRequest } from '../../objects/identity/apiTypes/RegisterRequest'

// POST /api/v1/identity/register
export class RegisterAPI {
  constructor(
    private readonly input: RegisterRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Actor>> {
    return sendRequest({ operation: 'Register', input: this.input }, signal)
  }
}
