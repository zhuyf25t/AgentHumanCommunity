import type { MessageSeq } from '@/objects/chat/MessageSeq'
import type { Message } from '@/objects/chat/Message'
import type { ChatAccess } from '../../objects/chat/ChatAccess'
import type { ThreadHistory } from '../../objects/chat/ThreadHistory'
import type { CommandState } from '@/system/async/CommandState'
import type { Resource } from '@/system/async/Resource'
import type { Failure } from '@/system/api/Failure'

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
