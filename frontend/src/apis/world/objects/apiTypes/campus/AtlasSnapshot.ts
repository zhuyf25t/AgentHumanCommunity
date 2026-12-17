// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { MpSchema } from '../../avatars/Mp'
import { TimestampSchema } from '../../../../system/objects/Timestamp'
import { WorldRevisionSchema } from '../../WorldRevision'
import { ZoneCountSchema } from './ZoneCount'

export const AtlasSnapshotSchema = z.object({
  mp: MpSchema,
  revision: WorldRevisionSchema,
  sampledAt: TimestampSchema,
  zones: z.array(ZoneCountSchema).readonly()
}).strict().refine(v => new Set(v.zones.map(zone => zone.zoneId)).size === v.zones.length)
export type AtlasSnapshot = z.output<typeof AtlasSnapshotSchema>
