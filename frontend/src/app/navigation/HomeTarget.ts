import { z } from 'zod/v3'
import { ConversationIdSchema, type ConversationId } from '../../apis/chat/objects/ConversationId'
import { type DockView } from '../../features/chat/objects/DockView'

export type HomeTarget =
  | { view: DockView; open?: never }
  | { open: ConversationId; view?: never }

export const HomeTargetSchema = z.union([
  z.object({ view: z.enum(["list", "contacts", "requests"]) }).strict(),
  z.object({ open: ConversationIdSchema }).strict()
])
