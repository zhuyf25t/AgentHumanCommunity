// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../../platform/http/Outcome'
import { sendRequest } from '../../../platform/http/sendRequest'
import type { Actor } from '../objects/Actor'
import type { LoginRequest } from '../objects/apiTypes/LoginRequest'

// POST /api/v1/identity/login
export class LoginAPI {
  constructor(
    private readonly input: LoginRequest
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<Actor>> {
    return sendRequest({ operation: 'Login', input: this.input }, signal)
  }
}
