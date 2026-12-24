// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export type FieldChange<T> = { before: T; after: T }

export function FieldChangeSchema<T, I>(item: z.ZodType<T, z.ZodTypeDef, I>) {
  return z.object({ before: item, after: item }).strict()
}
