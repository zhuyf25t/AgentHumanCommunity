import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { useResize } from '../../../../platform/browser/useResize'
import { describeFailure } from '../../../../platform/http/describeFailure'
import type { MessageSeq } from '../../../../apis/chat/objects/MessageSeq'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { openCard } from '../../../profile/stores/cardDialogStore'
import { useLiveWorldSelect } from '../../../world/stores/liveWorldStore'
import { authorLabel, riskNotes, thinkingSince } from '../../functions/messageText'
import { stillOnTheWay } from '../../functions/stillOnTheWay'
import { continuesTurn, dayDivider } from '../../functions/threadRhythm'
import { useChatNames } from '../../hooks/useChatNames'
import { useNow } from '../../hooks/useNow'
import type { ConversationController } from '../../objects/ConversationController'

type Props = { me:AccountId; peer:AccountId | null; conversation:ConversationController }

function AgentThinking({since}: {since:number}) {
  const now = useNow(Date.now() - since <= 420000)
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  if (now - since > 420000) return null
  return <li data-testid="agent-thinking" aria-live="polite"
    className="flex items-center gap-2 self-start rounded-control border border-dashed border-agent/50 border-l-[3px] border-l-agent bg-agent/5 px-3 py-1.5 text-xs text-muted">
    <span aria-hidden="true" className="flex gap-0.5">
      {[0,160,320].map(delay => <i key={delay} className="block h-1.5 w-1.5 animate-pulse bg-agent motion-reduce:animate-none" style={{animationDelay:delay+'ms'}} />)}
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
  const {history, earlier, loadEarlier, refreshHistory, access} = conversation
  const messages = history.kind === 'ready' ? history.data.messages : []
  const onTheWay = access.kind === 'writable' ? stillOnTheWay(access.outbox, access.after, messages, me) : []
  const waiting = useRef(0)
  const {nameOf,systemOf} = useChatNames(messages.flatMap(m => m.author.kind === 'Player' ? [m.author.id] : []))
  const controller = useLiveWorldSelect(live => peer ? live.others.get(peer)?.controller.kind ?? null : null)
  const since = thinkingSince(messages,me,peer,controller)
  const scroll = useRef<HTMLDivElement>(null)
  const anchor = useRef<Position | null>(null)
  // 往上翻看时来了新消息，不拽人回底部，只在下沿说一声。
  const last = messages.at(-1)
  const seen = useRef<MessageSeq | undefined>(undefined)
  const [behind, setBehind] = useState(false)
  function settle(node: HTMLDivElement) {
    anchor.current = position(node)
    if (anchor.current.bottom) seen.current = last?.seq
    setBehind(last !== undefined && seen.current !== last.seq)
  }
  useLayoutEffect(() => {
    const node = scroll.current
    const added = onTheWay.length > waiting.current
    waiting.current = onTheWay.length
    if (!node || !messages.length) { anchor.current = null; return }
    const prev = anchor.current
    // 自己刚说出口的话总要看得见，即使正翻在上面。
    const spoke = last?.author.kind === 'Player' && last.author.id === me && last.author.via === 'Human' && last.seq !== seen.current
    if (!prev || prev.bottom || spoke || added) node.scrollTop = node.scrollHeight
    else if (prev.seq) {
      const row = node.querySelector<HTMLElement>(`[data-seq="${prev.seq}"]`)
      if (row) node.scrollTop += row.getBoundingClientRect().top - node.getBoundingClientRect().top - prev.top
    }
    settle(node)
  })
  // 软键盘弹出或输入框长高会把列表压矮：原本看着最后一句的，仍看着最后一句。
  useResize(scroll, node => { if (anchor.current?.bottom) node.scrollTop = node.scrollHeight })
  return <div ref={scroll} onScroll={e => settle(e.currentTarget)} aria-label="聊天记录"
    className="min-h-12 flex-1 overflow-y-auto overscroll-contain px-3 py-2 text-sm [overflow-anchor:none]">
    {(history.kind === 'loading' || history.kind === 'idle') && <p role="status" className="text-muted">正在加载聊天记录…</p>}
    {history.kind === 'failed' && <p role="alert" className="text-danger">{describeFailure(history.failure)} <PixelButton onClick={refreshHistory}>重试</PixelButton></p>}
    {history.kind === 'empty' && !onTheWay.length && <p className="py-6 text-center text-xs text-muted">还没有消息</p>}
    {history.kind === 'ready' && !history.data.reachedStart && <button type="button" data-testid="history-earlier"
      className="mx-auto mb-2 block min-h-8 px-2 text-xs text-muted underline hover:text-text" disabled={earlier.kind === 'submitting'}
      onClick={() => {
        if (scroll.current) anchor.current = position(scroll.current)
        loadEarlier()
      }}>{earlier.kind === 'submitting' ? '正在加载…' : earlier.kind === 'failed' ? '重试加载更早消息' : '加载更早'}</button>}
    {earlier.kind === 'failed' && <p role="alert" className="text-xs text-danger">{describeFailure(earlier.failure)}</p>}
    <ol className="flex flex-col gap-2">
      {messages.map((message, index) => {
        const {author, body, sentAt, seq} = message
        const previous = messages[index - 1]
        const day = dayDivider(previous, message, Date.now())
        const divider = day && <li role="separator" aria-label={day} className="flex items-center gap-3 py-1 text-[11px] text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{day}</li>
        const label = authorLabel(author)
        const notes = riskNotes(message.flags)
        const key = message.conversation + '/' + seq
        const risk = !!notes.length && <span data-testid="message-risk" className="mt-1 text-[11px] text-system">{notes.join(' · ')}</span>
        if (author.kind === 'System') return <Fragment key={key}>{divider}<li data-testid="message" data-seq={seq}
          className="max-w-[92%] self-center rounded-[3px] border border-dashed border-edge/30 px-2.5 py-0.5 text-center text-xs text-muted [overflow-wrap:anywhere]">
          <span data-testid="message-label" className="text-system">{label}</span> · <p data-testid="message-body" data-raw={body}
            className="inline whitespace-pre-wrap">{systemOf(body)}</p>{risk}
        </li></Fragment>
        const mine = author.id === me
        const agent = author.via === 'Agent'
        const follows = continuesTurn(previous, message)
        const time = new Date(sentAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})
        return <Fragment key={key}>{divider}<li data-testid="message" data-seq={seq}
          data-mine={mine} data-via={author.via} title={follows ? time : undefined}
          className={`relative max-w-[min(85%,36rem)] rounded-control border px-3 py-1.5 shadow-[2px_2px_0_rgb(29_47_47/0.12)] [overflow-wrap:anywhere] ${mine ? 'self-end rounded-tr-none border-human/45 bg-[#f7e3d6]' : 'self-start rounded-tl-none border-edge/25 bg-field'} ${agent ? 'border-l-[3px] border-l-agent bg-[#f1e9f5]' : ''} ${follows ? '-mt-1' : ''}`}>
          <div className={follows ? 'sr-only' : 'mb-0.5 flex items-baseline gap-1.5 text-[11px]'}>
            {mine || follows ? <span data-testid="message-author" className="font-bold text-text">{nameOf(author.id)}</span>
              : <button type="button" data-testid="message-author" title="看名片" onClick={() => openCard(author.id)}
                className="font-bold text-text hover:underline">{nameOf(author.id)}</button>}
            <span data-testid="message-label" className={`rounded-[2px] px-1 leading-4 ${agent ? 'bg-agent text-on-human' : 'bg-human/12 text-human'}`}>{label}</span>
            <time className="ml-auto pl-2 text-muted" dateTime={sentAt}>{time}</time>
          </div>
          <p data-testid="message-body" className="text-sm leading-snug whitespace-pre-wrap">{body}</p>
          {risk}
        </li></Fragment>
      })}
      {onTheWay.map((text, i) => <li key={'waiting-' + i} data-testid="message-waiting"
        className="max-w-[min(85%,36rem)] self-end rounded-control rounded-tr-none border border-dashed border-human/45 bg-[#f7e3d6]/60 px-3 py-1.5 [overflow-wrap:anywhere]">
        <p className="text-sm leading-snug whitespace-pre-wrap">{text}</p>
        <p className="text-right text-[11px] text-muted">发送中…</p>
      </li>)}
      {since !== null && <AgentThinking key={since} since={since} />}
    </ol>
    {behind && <div className="sticky bottom-1 flex h-0 items-end justify-center">
      <PixelButton data-testid="history-latest" className="shrink-0 bg-gold! text-xs! pointer-coarse:min-h-10"
        onClick={() => scroll.current?.scrollTo({ top: scroll.current.scrollHeight })}>有新消息 ↓</PixelButton>
    </div>}
  </div>
}
