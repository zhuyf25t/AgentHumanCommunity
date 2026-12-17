// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { ReleaseIdSchema } from '../ReleaseId'

export const ArtIndexSchema = z.object({
  release: ReleaseIdSchema
}).strict()
export type ArtIndex = z.output<typeof ArtIndexSchema>
