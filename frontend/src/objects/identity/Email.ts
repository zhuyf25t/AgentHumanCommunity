// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const EmailSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).transform(s => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').toLowerCase()).refine(s => /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(s) &&
    !/[\x09-\x0d\x1c-\x20\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]/u.test(s)).refine(s => new RegExp("^[^@]+@[^@.]+([.][^@.]+)+$", 'u').test(s)).refine(s => s.length >= 5).refine(s => s.length <= 254).brand<"Email">()
export type Email = z.output<typeof EmailSchema>
