// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const PasswordSchema = z.string().refine(s => s.length >= 8).refine(s => s.length <= 128).brand<"Password">()
export type Password = z.output<typeof PasswordSchema>
