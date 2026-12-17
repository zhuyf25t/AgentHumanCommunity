import { useLayoutEffect, useRef } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { describeFailure } from '../../../../platform/http/describeFailure'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { openCard } from '../../../profile/stores/cardDialogStore'
import { useLiveWorldSelect } from '../../../world/stores/liveWorldStore'
import { authorLabel, riskNotes, thinkingSince } from '../../functions/messageText'
import { useChatNames } from '../../hooks/useChatNames'
import { useNow } from '../../hooks/useNow'
import type { ConversationController } from '../../objects/ConversationController'

type Props = { me:AccountId; peer:AccountId | null; conversation:ConversationController }

function AgentThinking({since}: {since:number}) {
  const now = useNow(Date.now() - since <= 420000)
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  if (now - since > 420000) return null
  return <li data-testid="agent-thinking" aria-live="polite"
    className="flex items-center gap-2 self-start rounded-panel rounded-tl-[4px] bg-raise px-3 py-1.5 text-xs text-muted shadow-[inset_2px_0_0_var(--color-agent)]">
    <span aria-hidden="true" className="flex gap-0.5">
      {[0,160,320].map(delay => <i key={delay} className="block h-1.5 w-1.5 animate-pulse rounded-full bg-agent" style={{animationDelay:delay+'ms'}} />)}
    </span>
    {seconds >= 60 ? `对方的 Agent 可能需要几分钟 · 已等 ${Math.floor(seconds/60)} 分 ${seconds%60} 秒`
      : `对方的 Agent 正在想怎么回${seconds >= 20 ? ' · 已等 '+seconds+' 秒' : '…'}`}
  </li>
}

type Position = { bottom:boolean; seq:string | undefined; top:number }
function position(node: HTMLDivElement): Position {
  const top = node.getBoundingClientRect().top
  const first = Array.from(node.querySelectorAll<HTMLElement>('[data-seq]')).find(row => row.getBoundingClientRect().bottom > top)
  return {bottom:node.scrollHeight-node.scrollTop-node.clientHeight < 12, seq:first?.dataset.seq,
    top:first ? first.getBoundingClientRect().top-top : 0}
}

export function MessageHistory({me,peer,conversation}: Props): React.JSX.Element {
  const {history, earlier, loadEarlier, refreshHistory} = conversation
  const messages = history.kind === 'ready' ? history.data.messages : []
  const {nameOf,systemOf} = useChatNames(messages.flatMap(m => m.author.kind === 'Player' ? [m.author.id] : []))
  const controller = useLiveWorldSelect(live => peer ? live.others.get(peer)?.controller.kind ?? null : null)
  const since = thinkingSince(messages,me,peer,controller)
  const scroll = useRef<HTMLDivElement>(null)
  const anchor = useRef<Position | null>(null)
  useLayoutEffect(() => {
    const node = scroll.current
    if (!node || !messages.length) { anchor.current = null; return }
    const prev = anchor.current
    if (!prev || prev.bottom) node.scrollTop = node.scrollHeight
    else if (prev.seq) {
      const row = node.querySelector<HTMLElement>(`[data-seq="${prev.seq}"]`)
      if (row) node.scrollTop += row.getBoundingClientRect().top - node.getBoundingClientRect().top - prev.top
    }
    anchor.current = position(node)
  })
  return <div ref={scroll} onScroll={e => {anchor.current=position(e.currentTarget)}} aria-label="聊天记录"
    className="min-h-12 flex-1 overflow-y-auto overscroll-contain px-3 py-2 text-sm [overflow-anchor:none]">
    {(history.kind === 'loading' || history.kind === 'idle') && <p role="status" className="text-muted">正在加载聊天记录…</p>}
    {history.kind === 'failed' && <p role="alert" className="text-danger">{describeFailure(history.failure)} <PixelButton onClick={refreshHistory}>重试</PixelButton></p>}
    {history.kind === 'empty' && <p className="py-6 text-center text-xs text-muted">还没有消息</p>}
    {history.kind === 'ready' && !history.data.reachedStart && <button type="button" data-testid="history-earlier"
      className="mx-auto mb-2 block text-xs underline" disabled={earlier.kind === 'submitting'}
      onClick={() => {
        if (scroll.current) anchor.current = position(scroll.current)
        loadEarlier()
      }}>{earlier.kind === 'submitting' ? '正在加载…' : earlier.kind === 'failed' ? '重试加载更早消息' : '加载更早'}</button>}
    {earlier.kind === 'failed' && <p role="alert" className="text-xs text-danger">{describeFailure(earlier.failure)}</p>}
    <ol className="flex flex-col gap-2">
      {messages.map(message => {
        const {author, body, sentAt, seq} = message
        const label = authorLabel(author)
        const notes = riskNotes(message.flags)
        const key = message.conversation + '/' + seq
        const risk = !!notes.length && <span data-testid="message-risk" className="mt-1 text-[11px] text-system">{notes.join(' · ')}</span>
        if (author.kind === 'System') return <li key={key} data-testid="message" data-seq={seq}
          className="max-w-[92%] self-center rounded-full bg-raise px-3 py-1 text-center text-xs text-muted [overflow-wrap:anywhere]">
          <span data-testid="message-label" className="text-system">{label}</span> · <p data-testid="message-body" data-raw={body}
            className="inline whitespace-pre-wrap">{systemOf(body)}</p>{risk}
        </li>
        const mine = author.id === me
        const agent = author.via === 'Agent'
        return <li key={key} data-testid="message" data-seq={seq}
          className={`max-w-[85%] rounded-panel px-3 py-1.5 [overflow-wrap:anywhere] ${mine ? 'self-end rounded-tr-[4px] bg-human/15' : 'self-start rounded-tl-[4px] bg-raise'} ${agent ? 'shadow-[inset_2px_0_0_var(--color-agent)]' : ''}`}>
          <div className="mb-0.5 flex items-baseline gap-1.5 text-[11px]">
            {mine ? <span data-testid="message-author" className="font-bold text-text">{nameOf(author.id)}</span>
              : <button type="button" data-testid="message-author" title="看名片" onClick={() => openCard(author.id)}
                className="font-bold text-text hover:underline">{nameOf(author.id)}</button>}
            <span data-testid="message-label" className={agent ? 'text-agent' : 'text-human'}>{label}</span>
            <time className="ml-auto pl-2 text-muted" dateTime={sentAt}>{new Date(sentAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</time>
          </div>
          <p data-testid="message-body" className="text-sm leading-snug whitespace-pre-wrap">{body}</p>
          {risk}
        </li>
      })}
      {since !== null && <AgentThinking key={since} since={since} />}
    </ol>
  </div>
}
