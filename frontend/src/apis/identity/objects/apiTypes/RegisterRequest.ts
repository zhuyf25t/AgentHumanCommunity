// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { EmailSchema } from '../Email'
import { HandleSchema } from '../Handle'
import { PasswordSchema } from '../credentials/Password'

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  handle: HandleSchema,
  invite: z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).optional(),
  password: PasswordSchema
}).strict().refine((v): v is {
  [K in keyof typeof v]: Exclude<(typeof v)[K], undefined>
} => Object.values(v).every(value => value !== undefined))
export type RegisterRequest = z.output<typeof RegisterRequestSchema>
