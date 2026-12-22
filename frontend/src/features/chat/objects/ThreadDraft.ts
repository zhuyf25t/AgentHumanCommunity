import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { MessageBody } from '../../../apis/chat/objects/messages/MessageBody'
import type { IdempotencyKey } from '../../../apis/system/objects/IdempotencyKey'
import type { Mp } from '../../../apis/world/objects/avatars/Mp'
import type { CommandState } from '../../../platform/async/CommandState'

/** 一段会话里正在写、正在发的话。 */
export type ThreadDraft = {
  draft: string
  intent: { body: MessageBody; key: IdempotencyKey; sentAtMs: number; cost: Mp } | null
  sending: CommandState<Message>
}
