// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export const PairingCodeSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => new RegExp("^[A-Z2-9]{8}$", 'u').test(s)).brand<"PairingCode">()
export type PairingCode = z.output<typeof PairingCodeSchema>
