// 由 scripts/generateApis.ts 根据公开契约生成，修改契约后运行 npm run gen:api。
import { z } from 'zod/v3'
import { AskIdSchema } from '../../agent/objects/owner/AskId'
import { ChatEventSchema } from '../../chat/objects/ChatEvent'
import { OwnerAskSchema } from '../../agent/objects/owner/OwnerAsk'
import { SocialEventSchema } from '../../social/objects/SocialEvent'
import { WorldEventSchema } from '../../world/objects/WorldEvent'

export const EventSchema = z.union([
  z.object({
    id: AskIdSchema,
    kind: z.literal("AskClosed")
  }).strict(),
  z.object({
    ask: OwnerAskSchema,
    kind: z.literal("AskPosted")
  }).strict(),
  z.object({
    event: ChatEventSchema,
    kind: z.literal("Chat")
  }).strict(),
  z.object({
    event: SocialEventSchema,
    kind: z.literal("Social")
  }).strict(),
  z.object({
    event: WorldEventSchema,
    kind: z.literal("World")
  }).strict()
])
export type Event = z.output<typeof EventSchema>
