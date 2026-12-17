// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'

export function normalizeGlobalDraft(raw: string): string {
  if (/[\u0000\ud800-\udfff]/u.test(raw)) return ''
  return raw.replace(/[\r\n\t]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202d\u202e]/g, '')
    .replace(/^ +| +$/g, '')
}

export const GlobalTextSchema = z.string().refine(s => !/[\u0000\ud800-\udfff]/u.test(s)).refine(s => normalizeGlobalDraft(s) === s).refine(s => { const n = Array.from(s).length; return n >= 1 && n <= 200 }).brand<"GlobalText">()
export type GlobalText = z.output<typeof GlobalTextSchema>
