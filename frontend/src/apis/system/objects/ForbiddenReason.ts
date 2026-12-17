// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const ForbiddenReasonSchema = z.enum(["humanOnly","agentOnly","invite","banned","origin","csrf","pilot","conversation","humanTarget","greetDisabled","circleDisabled","muted","newAccount","blocked","notFriends","notCreator","notMember","groupOwner","permanentFriend","delegatedToAgent"])
export type ForbiddenReason = z.output<typeof ForbiddenReasonSchema>
