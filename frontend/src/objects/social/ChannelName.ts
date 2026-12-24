// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const ChannelNameSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => !/^[\x00-\x20]|[\x00-\x20]$/.test(s)).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 24 }).brand<"ChannelName">()
export type ChannelName = z.output<typeof ChannelNameSchema>
