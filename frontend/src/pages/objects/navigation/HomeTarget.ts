import { z } from 'zod/v3'
import { ConversationIdSchema, type ConversationId } from '@/objects/chat/ConversationId'
import { type DockView } from '../chat/DockView'

export type HomeTarget =
  | { view: DockView; open?: never }
  | { open: ConversationId; view?: never }

export const HomeTargetSchema = z.union([
  z.object({ view: z.enum(["list", "contacts", "requests"]) }).strict(),
  z.object({ open: ConversationIdSchema }).strict()
])
