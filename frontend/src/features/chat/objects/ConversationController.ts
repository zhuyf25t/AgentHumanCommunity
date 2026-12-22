import type { MessageSeq } from '../../../apis/chat/objects/MessageSeq'
import type { Message } from '../../../apis/chat/objects/messages/Message'
import type { ChatAccess } from './ChatAccess'
import type { ThreadHistory } from './ThreadHistory'
import type { CommandState } from '../../../platform/async/CommandState'
import type { Resource } from '../../../platform/async/Resource'
import type { Failure } from '../../../platform/http/Failure'

// 从可写分支收窄后才能获得编辑和提交能力。服务器仍逐笔检查发言资格。
export type Composer = {
  kind: 'writable'
  draft: string
  setDraft: (value: string) => void
  send: () => void
  sending: CommandState<Message>
  /** 还在路上的话，以及第一句出发时记录里最后一条的序号。 */
  outbox: readonly string[]
  after: MessageSeq | null
}

export type ConversationController = {
  history: Resource<ThreadHistory>
  earlier: CommandState<void>
  loadEarlier: () => void
  refreshHistory: () => void
  access: Exclude<ChatAccess, { kind: 'writable' }> | Composer
  readError: Failure | null
}
