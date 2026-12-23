import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { MessageBody } from '../../../apis/chat/objects/messages/MessageBody'
import type { MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import type { IdempotencyKey } from '../../../apis/system/objects/IdempotencyKey'
import type { Mp } from '../../../apis/world/objects/avatars/Mp'
import type { CommandState } from '../../../platform/async/CommandState'

/** 一段会话里正在写、正在发的话。 */
export type ThreadDraft = {
  draft: string
  /** 已经按下发送、还没得到回执的话，按先后排。第一句正在路上。 */
  outbox: readonly string[]
  /** 第一句出发时，记录里最后一条的序号。回执没到、消息先到时据此认出它。 */
  after: MessageSeq | null
  intent: { body: MessageBody; key: IdempotencyKey; sentAtMs: number; cost: Mp } | null
  /** intent 那句没等到回执，也许其实已经送到。再发时先用原键单独确认它，对方才不会看到两遍。 */
  unsure: boolean
  sending: CommandState<Message>
}
