// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { EmailSchema } from '../Email'
import { HandleSchema } from '../Handle'
import { PasswordSchema } from '../Password'

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  handle: HandleSchema,
  password: PasswordSchema
}).strict()
export type RegisterRequest = z.output<typeof RegisterRequestSchema>
