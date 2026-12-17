import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { AskId } from '@/apis/agent/objects/owner/AskId'
import type { ConversationId } from '@/apis/chat/objects/ConversationId'
import { MessageSchema, type Message } from '@/apis/chat/objects/messages/Message'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { authorLabel, parseDraft, riskNotes, systemText } from '@/features/chat/functions/messageText'
import { SpriteFace } from '@/features/profile/components/SpriteFace'
import type { PreviewSample } from './PreviewSample'

type Props = {
  sample: PreviewSample
  expanded: boolean
  onExpanded: (value: boolean) => void
}

function rooms({ relations, cards }: PreviewSample) {
  return [
    ...relations.friends.map(({ conversation, other }) => {
      const face = cards.get(other)?.face
      return { conversation, name: face?.displayName ?? '同学', kind: '私聊', skinId: face?.skinId }
    }),
    ...relations.circles.map(({ conversation, name }) => ({ conversation, name, kind: '圈', skinId: null })),
    ...relations.groups.map(({ conversation, name }) => ({ conversation, name, kind: '永久群', skinId: null }))
  ]
}

function bubble(sample: PreviewSample, message: Message) {
  const { author, body, flags, seq } = message
  if (author.kind === 'System') {
    const text = systemText(body, handle => {
      const card = [...sample.cards.values()].find(item => item.handle === handle)
      return card?.accountId === sample.self.accountId ? '你' : card?.face.displayName ?? null
    })
    return <li className="text-center text-xs text-system" key={seq}>系统 · {text}</li>
  }
  const face = sample.cards.get(author.id)?.face
  const mine = author.id === sample.self.accountId
  return <li className={'flex gap-2 ' + (mine ? 'flex-row-reverse' : '')} key={seq}>
    {face && <SpriteFace skinId={face.skinId} label={face.displayName} />}
    <div className={'flex min-w-0 max-w-[80%] flex-col ' + (mine ? 'items-end' : 'items-start')}>
      <p className="mb-1 text-xs text-muted">{mine ? '我' : face?.displayName}
        <span className={author.via === 'Human' ? 'text-human' : 'text-agent'}> · {authorLabel(author)}</span>
      </p>
      <p className={'max-w-full rounded-xl px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] ' +
        (mine ? 'bg-human/20' : 'bg-raise')}>{body}</p>
      {flags.length > 0 && <span className="mt-1 text-[11px] text-settled">{riskNotes(flags).join(' · ')}，请谨慎辨别</span>}
    </div>
  </li>
}

const messagesEmpty: readonly Message[] = []

export const PreviewSocial = memo(function PreviewSocial({ sample, expanded, onExpanded }: Props): ReactElement {
  const [histories, setHistories] = useState(sample.messages)
  const [drafts, setDrafts] = useState(new Map<ConversationId, string>())
  const [opened, setOpened] = useState<ConversationId | null>(null)
  const [read, setRead] = useState(new Set<ConversationId>())
  const [answers, setAnswers] = useState(new Map<AskId, string>())
  const log = useRef<HTMLUListElement>(null)
  const threads = useMemo(() => rooms(sample).map(room => {
    const history = histories.get(room.conversation) ?? messagesEmpty
    const last = history.at(-1)
    const unread = read.has(room.conversation) ? 0 : history.reduce((count, { author }) =>
      author.kind === 'System' ? count : author.id === sample.self.accountId ? 0 : count + 1, 0)
    return { ...room, last, unread }
  }).sort((a, b) => (b.last?.sentAt ?? '').localeCompare(a.last?.sentAt ?? '')), [sample, histories, read])
  const unread = threads.reduce((count, room) => count + room.unread, 0)
  const thread = threads.find(room => room.conversation === opened)
  const messages = opened ? histories.get(opened) ?? messagesEmpty : messagesEmpty
  const draft = opened ? drafts.get(opened) ?? '' : ''
  const body = draft.trim() ? parseDraft(draft) : null

  useLayoutEffect(() => {
    if (expanded && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [expanded, opened, messages])

  function edit(value: string) {
    if (opened) setDrafts(previous => new Map(previous).set(opened, value))
  }

  function send() {
    if (!opened || !body) return
    const sentAt = new Date().toISOString()
    setHistories(previous => {
      const history = previous.get(opened) ?? messagesEmpty
      const message = MessageSchema.parse({
        conversation: opened, seq: (history.at(-1)?.seq ?? 0) + 1, body, sentAt,
        author: { kind: 'Player', id: sample.self.accountId, via: 'Human' },
        flags: /https?:\/\//i.test(body) ? ['ContainsUrl'] : []
      })
      return new Map(previous).set(opened, [...history, message])
    })
    edit('')
  }

  return (
    <section data-testid="chat-dock" aria-label="聊天" data-expanded={expanded}
      className={expanded
        ? 'absolute inset-y-0 right-0 z-20 flex w-[360px] max-w-full flex-col border-l border-line bg-panel-solid shadow-[-12px_0_32px_rgb(0_0_0/0.25)] max-md:z-40 max-md:w-full'
        : 'absolute right-3 bottom-3 z-10 rounded-panel border border-line bg-panel shadow-lg max-md:bottom-[84px]'}>
      <header className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5">
        <button type="button" aria-expanded={expanded} className="flex cursor-pointer items-center gap-2 text-sm font-bold"
          onClick={() => onExpanded(!expanded)}>
          {!expanded && <PixelIcon name="chat" className="h-4 w-4 text-mp-new" />}
          聊天
          <span aria-label={'未读 ' + unread + ' 条'} data-testid="chat-unread-total"
            className={'rounded-full px-1.5 text-[11px] font-normal leading-[18px] ' +
              (unread ? 'bg-hp text-white' : 'bg-raise text-muted')}>{unread}</span>
        </button>
        {expanded && <div className="flex items-center gap-2">
          <span className="text-xs text-muted">仅本地可见</span>
          <PixelButton aria-label="收起聊天" onClick={() => onExpanded(false)}>→</PixelButton>
        </div>}
      </header>
      {expanded && (!thread
        ? <div className="min-h-0 flex-1 overflow-y-auto border-t border-line">
            {sample.asks.map(ask => (
              <div key={ask.id} className="m-3 rounded-[10px] border border-agent/40 bg-agent/10 p-3 text-sm">
                <h3 className="text-xs font-bold text-agent">Agent 请示</h3>
                <p className="my-2">{ask.question}</p>
                {answers.has(ask.id) ? <p role="status" className="text-xs text-muted">已选「{answers.get(ask.id)}」</p>
                  : <div className="flex flex-wrap gap-1.5">
                    {ask.options.map(option => <PixelButton key={option} className="!px-2 !text-xs"
                      onClick={() => setAnswers(previous => new Map(previous).set(ask.id, option))}>{option}</PixelButton>)}
                  </div>}
              </div>
            ))}
            <ul aria-label="会话">
              {threads.map(room => (
                <li key={room.conversation}>
                  <button type="button" className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-3 text-left hover:bg-raise"
                    onClick={() => { setOpened(room.conversation); setRead(previous => new Set(previous).add(room.conversation)) }}>
                    {room.skinId ? <SpriteFace skinId={room.skinId} label={room.name} />
                      : <span aria-hidden className={'grid size-9 shrink-0 place-items-center rounded-[9px] bg-raise font-bold ' +
                        (room.kind === '圈' ? 'text-settled' : 'text-mp-new')}>{room.kind === '圈' ? '圈' : '群'}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold">{room.name}
                        <span className="ml-2 text-[11px] font-normal text-muted">{room.kind}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">{room.last?.body}</span>
                    </span>
                    {room.unread > 0 && <span aria-label={'未读 ' + room.unread + ' 条'} className="size-2 shrink-0 rounded-full bg-hp" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        : <div className="flex min-h-0 flex-1 flex-col border-t border-line">
            <div className="flex items-center gap-3 p-3">
              <PixelButton aria-label="返回会话列表" onClick={() => setOpened(null)}>←</PixelButton>
              <h3 className="truncate text-sm font-bold">{thread.name}</h3>
              <span className="text-xs text-muted">{thread.kind}</span>
            </div>
            <ul ref={log} role="log" aria-label="聊天记录" aria-live="polite"
              className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {messages.map(message => bubble(sample, message))}
            </ul>
            {draft.trim() && !body && <p role="alert" className="px-3 text-xs text-danger">请输入 1 至 500 字的消息。</p>}
            <form className="flex gap-2 border-t border-line p-3" onSubmit={event => { event.preventDefault(); send() }}>
              <textarea rows={2} data-testid="chat-input" className="min-w-0 flex-1 resize-none rounded-control bg-raise p-2 text-sm"
                aria-label="消息正文" placeholder="输入消息… Enter 发送，Shift+Enter 换行"
                value={draft} onChange={event => edit(event.target.value)}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  send()
                }} />
              <PixelButton type="submit" data-testid="chat-send" disabled={!body}
                className="!bg-human font-bold !text-[#1d1206] disabled:!bg-raise disabled:!text-muted">发送</PixelButton>
            </form>
          </div>)}
    </section>
  )
})
