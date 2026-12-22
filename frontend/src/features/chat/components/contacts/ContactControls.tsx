import type { ReactNode } from 'react'
import type { ConversationId } from '../../../../apis/chat/objects/ConversationId'
import { PixelButton } from '../../../../components/ui/PixelButton'
import type { CommandState } from '../../../../platform/async/CommandState'
import { socialErrorText } from '../../../social/functions/socialText'
import { openThread, useChat } from '../../chatStore'
import { unreadText } from '../../functions/unreadText'
import { useClearHistory } from '../../hooks/useClearHistory'

type RowProps = {
  id: ConversationId
  kind: 'friend' | 'group' | 'circle'
  unread: number
  title: string
  detail: string
  face?: ReactNode
  children?: ReactNode
  toggle?: () => void
  busy: boolean
  expanded: boolean
}
export function ContactRow({id,kind,unread,title,detail,face,children,toggle,busy,expanded}: RowProps) {
  const {open} = useChat()
  return <li data-testid={kind+'-item'} data-conversation={id} className="grid grid-cols-1 gap-1 rounded-control p-1.5 text-xs hover:bg-raise/60">
    <div className="flex items-center gap-2 rounded-control has-aria-pressed:bg-raise-2">
      {face}
      <button type="button" className="min-w-0 flex-1 rounded-control px-1 py-1 text-left hover:bg-raise"
        aria-pressed={open===id} onClick={() => openThread(id, 'contacts')}>
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <span className="truncate">{title}</span>
          {unread > 0 && <span aria-label={`未读 ${unread} 条`}
            className={kind === 'friend' ? 'shrink-0 rounded-[3px] bg-hp px-1 text-[10px] font-bold text-on-human' : 'h-2 w-2 shrink-0 bg-muted text-[0px]'}>{unreadText(unread)}</span>}
        </span>
        <span className="block truncate text-muted">{detail}</span>
      </button>
      {toggle && <PixelButton data-testid="contact-menu" aria-label={title + ' 的操作'} aria-expanded={expanded}
        className="min-h-7! px-2! max-md:min-h-10! max-md:min-w-10! pointer-coarse:min-h-10! pointer-coarse:min-w-10!" disabled={busy} onClick={toggle}>•••</PixelButton>}
    </div>
    {children}
  </li>
}

type ConfirmProps = {
  state: CommandState<unknown>; children: ReactNode; action:string
  onConfirm:() => void; onCancel:() => void
}
export function Confirm({state,children,action,onConfirm,onCancel}:ConfirmProps) {
  const busy = state.kind === 'submitting'
  return <div className="grid gap-2 rounded-control bg-ground/60 p-2 text-muted">
    <p>{children}</p>
    <div className="flex gap-1.5">
      <PixelButton pending={busy} onClick={onConfirm} className="text-danger!">{action}</PixelButton>
      <PixelButton disabled={busy} onClick={onCancel}>取消</PixelButton>
    </div>
  </div>
}

export function Feedback({state}: {state: CommandState<unknown>}) {
  return state.kind === 'failed' ? <p role="alert" className="text-danger">{socialErrorText(state.failure,Date.now())}</p> : null
}

export function ClearConfirm({id,refresh,onCancel}:{id:ConversationId;refresh:()=>void;onCancel:()=>void}) {
  const {command,clear} = useClearHistory(id,refresh)
  if (command.kind === 'succeeded') return <p role="status" className="text-muted">已清空你这边的记录。</p>
  return <>
    <Confirm state={command} action="确认清空" onConfirm={() => void clear()} onCancel={onCancel}>
      只清空你这边的聊天记录，保留关系。清空后无法恢复。
    </Confirm>
    <Feedback state={command} />
  </>
}
