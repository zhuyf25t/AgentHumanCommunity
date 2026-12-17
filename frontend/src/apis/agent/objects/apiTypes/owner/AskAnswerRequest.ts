// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AskIdSchema } from '../../owner/AskId'
import { ChoiceIndexSchema } from './ChoiceIndex'

export const AskAnswerRequestSchema = z.object({
  ask: AskIdSchema,
  choice: ChoiceIndexSchema
}).strict()
export type AskAnswerRequest = z.output<typeof AskAnswerRequestSchema>
