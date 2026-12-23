import { useEffect, useRef, useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { ConversationId } from '../../../../apis/chat/objects/ConversationId'
import type { GroupId } from '../../../../apis/social/objects/groups/GroupId'
import { LeaveGroupAPI } from '../../../../apis/social/groups/LeaveGroupAPI'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { useMediaQuery } from '../../../../platform/browser/useMediaQuery'
import { describeFailure } from '../../../../platform/http/describeFailure'
import { openCard } from '../../../profile/stores/cardDialogStore'
import { useSocial } from '../../../social/socialStore'
import { remainingLabel, socialErrorText } from '../../../social/functions/socialText'
import { useLiveWorldSelect } from '../../../world/stores/liveWorldStore'
import { retryWorldInfo, useWorldInfoState } from '../../../world/stores/worldStore'
import { closeThread, forgetThread, useChat } from '../../chatStore'
import { draftRoom, parseDraft } from '../../functions/messageText'
import { useClearHistory } from '../../hooks/useClearHistory'
import { useSocialCommand } from '../../hooks/useSocialCommand'
import { peerFrom, useChatNames } from '../../hooks/useChatNames'
import type { ChatAccess } from '../../objects/ChatAccess'
import type { Composer, ConversationController } from '../../objects/ConversationController'
import { GroupBanner } from './GroupBanner'
import { MessageHistory } from './MessageHistory'
import { PromoteBanner } from './PromoteBanner'

type Props = { me:AccountId; id:ConversationId; conversation:ConversationController; refresh:() => void }

const reasons: Record<Exclude<ChatAccess,{kind:'writable'}>['reason'],string> = {
  checking:'正在确认会话权限…', denied:'已无权查看此会话', voting:'表决中，群成立后才能聊天',
  expiredFriend:'好友关系已过期，再次搭话后可继续聊天', outOfCircle:'圈里的话要人在圈里说。走进圈内才能发言',
  circleGone:'圈已消散，只能查看记录', groupGone:'群已解散，只能查看记录',
  agentAway:'托管角色不在场，进入世界并走进圈内才能发言', cooldown:'社交冷却中，暂时不能发言'
}

function DeleteHistory({id,group,refresh}:{id:ConversationId;group:GroupId | null;refresh:()=>void}) {
  const [confirming,setConfirming] = useState(false)
  const {clear,command} = useClearHistory(id,refresh)
  const {state,run} = useSocialCommand(refresh)
  const progress = group ? state : command
  const busy = progress.kind === 'submitting'
  if (!confirming) return <button type="button" data-testid="chat-delete-history" className="ml-2 underline hover:text-text"
    onClick={() => setConfirming(true)}>删除这段记录</button>
  return <div className="mt-1 flex flex-wrap items-center gap-1.5">
    <p>只删除你这边的记录，无法恢复。{group && '你将放弃这个群的阅读资格。'}</p>
    <PixelButton data-testid="chat-delete-confirm" pending={busy}
      onClick={() => void (group ? run(() => new LeaveGroupAPI({group}).send(), () => forgetThread(id)) : clear())}>确认删除</PixelButton>
    <PixelButton disabled={busy} onClick={() => setConfirming(false)}>取消</PixelButton>
    {progress.kind === 'failed' && <p role="alert" className="text-danger">{socialErrorText(progress.failure, Date.now())}</p>}
  </div>
}

function MessageEditor({editor}:{editor:Composer}) {
  const composing = useRef(false)
  // 软键盘按不出 Shift+Enter：触屏上回车就换行，点「发送」发出。接了键盘的平板可以按 Ctrl+Enter。
  const touch = useMediaQuery('(pointer: coarse)')
  const {draft,sending,setDraft,send} = editor
  const valid = parseDraft(draft) !== null
  const room = draftRoom(draft)
  const submit = () => { if (!composing.current && valid) send() }
  return <div className="shrink-0 border-t border-line px-3 py-2.5">
    <div className="flex items-end gap-2">
      <textarea rows={2} data-testid="chat-input" aria-label="消息正文" enterKeyHint={touch ? 'enter' : 'send'}
        placeholder={touch ? '输入消息…' : '输入消息…\nEnter 发送，Shift+Enter 换行'}
        className="field-sizing-content max-h-[min(148px,30dvh)] min-h-14 min-w-0 flex-1 resize-none rounded-control border-2 border-edge/30 bg-field px-2.5 py-1.5 text-sm placeholder:text-muted/70 focus:border-edge focus:outline-none"
        value={draft} onChange={event => setDraft(event.target.value)}
        onCompositionStart={() => {composing.current=true}} onCompositionEnd={() => {composing.current=false}}
        onKeyDown={event => {
          // Esc 放下输入框，方向键就又能走路；草稿留着。
          if (event.key === 'Escape' && !composing.current && !event.nativeEvent.isComposing) {
            event.stopPropagation()
            event.currentTarget.blur()
            return
          }
          if (event.key !== 'Enter' || event.shiftKey || composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (touch && !event.ctrlKey && !event.metaKey) return
          event.preventDefault()
          if (!event.repeat) submit()
        }} />
      <PixelButton data-testid="chat-send" tone="primary" className="min-h-[52px]!"
        disabled={!valid} onClick={submit}>发送</PixelButton>
    </div>
    {room && <p role="status" data-testid="chat-room" className={'mt-1 text-xs ' + (room.over ? 'text-danger' : 'text-muted')}>{room.text}</p>}
    {draft.trim() && !valid && !room && <p role="alert" className="mt-1 text-xs text-danger">这些字符发不出去，换一种写法试试</p>}
    {sending.kind === 'failed' && <p role="alert" data-testid="chat-error" className="mt-1 text-xs text-danger">{socialErrorText(sending.failure,Date.now())}</p>}
  </div>
}

export function ThreadView({me,id,conversation,refresh}: Props): React.JSX.Element {
  const {relations,inbox,relationState,inboxState} = useSocial()
  const info = useWorldInfoState()
  const cooldownUntil = useLiveWorldSelect(live => live.self?.socialCooldownUntil)
  const {histories, view} = useChat()
  const preview = inbox.find(e => e.conversation === id)
  const friend = relations?.friends.find(f => f.conversation === id)
  const circle = relations?.circles.find(c => c.conversation === id)
  const group = relations?.groups.find(g => g.conversation === id)
  const {access} = conversation
  const peer = friend?.other ?? peerFrom(me, preview, histories.get(id))
  const {nameOf} = useChatNames(peer ? [peer] : [])
  const channel = circle ? 'InCircle' : group ? 'InGroup' : friend ? 'Direct' : preview?.channel.kind
  const panel = useRef<HTMLDivElement>(null)
  // 只在点开会话的那一刻把光标放进输入框。之后走进圈里才能发言时不抢焦点，免得正按着的方向键变成打字。
  // 触屏不自动弹出软键盘。
  useEffect(() => {
    if (!window.matchMedia?.('(pointer: fine)').matches) return
    panel.current?.parentElement?.querySelector<HTMLTextAreaElement>('[data-testid=chat-input]')?.focus({ preventScroll: true })
  }, [])
  const back = view === 'contacts' ? '返回通讯录' : '返回会话列表'
  return <>
    <div ref={panel} className="flex shrink-0 items-center gap-2 border-b-2 border-edge/15 px-3 py-2">
      <PixelButton data-testid="chat-back" aria-label={back} title={back} className="min-h-7! px-2! text-xs! dock-over:min-h-10! dock-over:min-w-10! pointer-coarse:min-h-10! pointer-coarse:min-w-10!"
        onClick={() => closeThread(id)}>←</PixelButton>
      {peer ? <button type="button" data-testid="chat-peer-card" title="看名片" onClick={() => openCard(peer)}
          className="truncate py-1 text-sm font-bold underline pointer-coarse:min-h-10 decoration-line decoration-dotted underline-offset-4 hover:decoration-text">{nameOf(peer)}</button>
        : <span className="truncate text-sm font-bold">{group?.name ?? circle?.name ?? (channel === 'InCircle' ? '已消散的圈' : '会话')}</span>}
      {channel && <span className="shrink-0 rounded-[2px] border border-edge/30 px-1 text-[10px] leading-4 text-muted">{channel === 'Direct' ? '私聊' : channel === 'InCircle' ? '圈' : '群'}</span>}
    </div>
    {friend && access.kind === 'writable' && <PromoteBanner friend={friend} outgoing={relations?.outgoing ?? []} incoming={relations?.incoming ?? []} refresh={refresh} />}
    {group && relations && access.kind !== 'unavailable' && <GroupBanner group={group} me={me} relations={relations} refresh={refresh} />}
    {access.kind === 'unavailable' ? <div className="flex-1 text-sm text-muted">
      {access.reason === 'voting' && group && relations && <GroupBanner group={group} me={me} relations={relations} refresh={refresh} />}
      <p role="status" className="p-3">{access.reason === 'checking' && relationState.kind === 'failed'
        ? describeFailure(relationState.failure) + '。连上后会自动回到这段对话，没发出的话还在。' : reasons[access.reason]}</p>
      <div className="flex flex-wrap gap-2 px-3">
        {(relationState.kind === 'failed' || inboxState.kind === 'failed') && <PixelButton onClick={refresh}>重新读取关系和消息</PixelButton>}
        {info.kind === 'failed' && <PixelButton onClick={retryWorldInfo}>重新读取世界规则</PixelButton>}
      </div>
    </div> : <>
      <MessageHistory key={id} me={me} peer={peer} conversation={conversation} />
      {conversation.readError && conversation.history.kind !== 'failed' && <p role="alert" className="px-3 py-1 text-xs text-danger">
        {describeFailure(conversation.readError)} <button type="button" className="underline" onClick={conversation.refreshHistory}>重试同步</button>
      </p>}
      {access.kind === 'writable' ? <MessageEditor editor={access} /> :
        <div data-testid="chat-readonly" className="m-3 rounded-control border border-dashed border-edge/35 bg-raise px-2 py-1.5 text-xs text-muted">
          {access.reason === 'cooldown' && cooldownUntil
            ? '社交冷却中，' + remainingLabel(cooldownUntil, Date.now()) + '后可以继续聊' : reasons[access.reason]}
          {(access.reason === 'circleGone' || (access.reason === 'groupGone' && group)) &&
            <DeleteHistory id={id} group={group?.id ?? null} refresh={refresh} />}
        </div>}
    </>}
  </>
}
