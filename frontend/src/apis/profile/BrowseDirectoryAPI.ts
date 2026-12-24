// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import type { Outcome } from '../../system/api/Outcome'
import { sendRequest } from '../../system/api/sendRequest'
import type { DirectoryPage } from '../../objects/profile/apiTypes/DirectoryPage'
import type { DirectorySearchTerm } from '../../objects/profile/apiTypes/DirectorySearchTerm'
import type { Handle } from '../../objects/identity/Handle'

// GET /api/v1/profile/directory
export class BrowseDirectoryAPI {
  constructor(
    private readonly input: { readonly after?: Handle; readonly q?: DirectorySearchTerm }
  ) {}

  send(signal?: AbortSignal): Promise<Outcome<DirectoryPage>> {
    return sendRequest({ operation: 'BrowseDirectory', input: this.input }, signal)
  }
}
