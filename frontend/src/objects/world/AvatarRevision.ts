// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const AvatarRevisionSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => new RegExp("^[0-9a-f]{32}$", 'u').test(s)).brand<"AvatarRevision">()
export type AvatarRevision = z.output<typeof AvatarRevisionSchema>
