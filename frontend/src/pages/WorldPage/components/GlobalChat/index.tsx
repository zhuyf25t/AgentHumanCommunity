import { useEffect, useRef, useState } from 'react'
import type { GlobalLine } from '../../../../apis/community/objects/global/GlobalLine'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import { getSessionVersion } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { openCard } from '../../../../features/profile/stores/cardDialogStore'
import { codePoints } from '../../../../features/social/functions/socialText'
import { useSocial } from '../../../../features/social/socialStore'
import { useMediaQuery } from '../../../../platform/browser/useMediaQuery'
import { useResize } from '../../../../platform/browser/useResize'
import { describeFailure } from '../../../../platform/http/describeFailure'
import type { Failure } from '../../../../platform/http/Failure'
import { useSocialClock } from '../../hooks/useSocialClock'
import type { ReportSelection } from '../../objects/ReportSelection'
import { ReportForm } from '../social/ReportForm'
import { speakNote } from './mergeGlobalFeed'
import { useGlobalChat, validateDraft } from './useGlobalChat'

type Props = {
  accountId: AccountId
  visible: boolean
  /** 重新读取关系和屏蔽名单。 */
  reloadRelations: () => void
}

function failureNote(failure: Failure) {
  if (failure.kind === 'transport') return '发送结果未知，已保留草稿。请先查看频道再决定是否重发。'
  const e = failure.error
  if (e.kind === 'RateLimited') return null
  if (e.kind === 'Invalid') return '请写 1 至 200 个有效字符'
  if (e.kind === 'Forbidden') {
    if (e.reason === 'muted') return '当前账号已被全服禁言'
    if (e.reason === 'newAccount') return '注册满 10 分钟后才能发言'
  }
  return describeFailure(failure)
}

export function GlobalChat(props: Props) {
  return <Channel key={props.accountId + '/' + getSessionVersion()} {...props} />
}

function Channel({ accountId, visible, reloadRelations }: Props) {
  const { relations, relationState } = useSocial()
  const touch = useMediaQuery('(pointer: coarse)')
  const { feed, stale, command, draft, edit, send, hideReported, refresh, retryAtMs } = useGlobalChat(accountId, visible)
  const [report, select] = useState<Extract<ReportSelection, { kind: 'line' }> | null>(null)
  const [notice, setNotice] = useState('')
  const list = useRef<HTMLOListElement>(null)
  const atEnd = useRef(true)
  // 往上翻看时来了新消息，只在下沿说一声，与私聊一致。
  const newest = useRef('')
  const [behind, setBehind] = useState(false)
  const data = feed.kind === 'ready' ? feed.data : null
  const now = useSocialClock(visible && (retryAtMs > Date.now() || !!data?.lines.length ||
    (!!data && data.gate.kind !== 'Allowed' && Date.parse(data.gate.canSpeakAt) > Date.now())))
  const limits = data ? speakNote(data.gate, now) : null
  const remaining = Math.ceil((retryAtMs - now) / 1000)
  const blocked = new Set(relations?.blocked)
  const recent = data?.lines.filter(line => Date.parse(line.at) >= now - 30 * 60_000) ?? []
  const shown = relations ? recent.filter(line => !blocked.has(line.from) && !data?.reported.has(line.seq)) : []
  const last = shown.at(-1)
  const lastKey = last ? last.epoch + '/' + last.seq : ''
  const selected = report && shown.find(line => line.from !== accountId && line.epoch === report.epoch && line.seq === report.seq)
  useEffect(() => {
    if (!visible || !selected) select(null)
  }, [visible, selected])
  useEffect(() => {
    const panel = list.current
    if (!visible || !panel || selected) return
    // 正往上翻看时，新消息不把人拽回底部。自己刚发的除外。
    if (atEnd.current || last?.from === accountId && lastKey !== newest.current) {
      panel.scrollTop = panel.scrollHeight
      newest.current = lastKey
    }
    setBehind(lastKey !== newest.current)
  }, [lastKey, last?.from, accountId, visible, selected])
  useEffect(() => { atEnd.current = true }, [visible])
  useResize(list, node => { if (atEnd.current && !selected) node.scrollTop = node.scrollHeight }, visible)
  if (!visible) return null

  function startReport(line: GlobalLine) {
    if (line.from === accountId) return
    setNotice('')
    select({ kind: 'line', epoch: line.epoch, seq: line.seq })
  }

  const invalid = !validateDraft(draft).success
  const over = codePoints(draft.trim()) - 200
  const note = limits ?? (remaining > 0 ? '还需等待 ' + remaining + ' 秒再发言' :
    over > 0 ? `超出 ${over} 字，一条最多 200 字` :
    draft.trim() && invalid ? '请写 1 至 200 字，不含非法控制字符' :
    command.kind === 'failed' ? failureNote(command.failure) : null)

  return <div data-testid="global-chat" className="flex min-h-0 flex-1 flex-col border-t border-line">
    <p className="m-0 px-3 py-2 text-[11px] leading-4 text-muted">
      全服聊天仅对真人开放，所有场景都能看到。保留近 30 分钟最多 200 条消息。被举报的消息会保留 30 天供管理员查看。
    </p>
    <ol ref={list} onScroll={({ currentTarget: panel }) => {
      atEnd.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24
      if (atEnd.current) { newest.current = lastKey; setBehind(false) }
    }} className="m-0 grid min-h-0 flex-1 list-none content-start gap-1.5 overflow-y-auto px-3 pb-2">
      {feed.kind === 'failed' ? <li role="alert" className="text-sm">
        {describeFailure(feed.failure)} <PixelButton onClick={refresh}>重试</PixelButton>
      </li> : relationState.kind === 'failed' ? <li role="alert" className="text-sm">
        屏蔽名单加载失败，暂时无法显示消息。 <PixelButton onClick={reloadRelations}>重试</PixelButton>
      </li>
      : !data || !relations ? <li role="status" className="text-xs text-muted">正在加载频道和屏蔽名单…</li>
      : !shown.length ? <li className="py-6 text-center text-xs text-muted">
        {!recent.length ? '最近 30 分钟还没有人说话' : '过滤屏蔽和已举报消息后，暂无可见消息'}
      </li>
      : shown.map(line => <li key={line.epoch + '/' + line.seq} data-testid="global-line"
        className="group text-sm leading-5">
        <button type="button" title="看名片" onClick={() => openCard(line.from)}
          className={'font-bold hover:underline ' + (line.from === accountId ? 'text-human' : 'text-mp-new')}>@{line.handle}</button>
        <time className="ml-1.5 text-[11px] text-muted" dateTime={line.at}>
          {new Date(line.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
        </time>
        {line.from !== accountId && <button type="button" data-testid="global-report"
          aria-label={'举报 @' + line.handle + ' 的消息'} aria-expanded={selected === line}
          className="ml-1.5 cursor-pointer text-[11px] text-muted hover:text-danger pointer-coarse:-my-2 pointer-coarse:min-h-9 pointer-coarse:px-2 focus:opacity-100 md:pointer-fine:opacity-0 md:pointer-fine:group-hover:opacity-100"
          onClick={() => selected === line ? select(null) : startReport(line)}>举报</button>}
        <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{line.text}</div>
        {selected === line && report && <ReportForm target={report} onClose={() => select(null)}
          onLineExpired={() => {
            setNotice('所选消息已过期，无法举报。')
            refresh()
          }} onReported={target => {
            if (target.kind !== 'line') return
            hideReported(target.epoch, target.seq)
            select(null)
            setNotice('已举报，仅在你的频道窗口隐藏了这条消息。')
          }} />}
      </li>)}
    </ol>
    {behind && <div className="relative"><PixelButton data-testid="global-latest"
      className="absolute bottom-1 left-1/2 -translate-x-1/2 bg-gold! text-xs! pointer-coarse:min-h-10"
      onClick={() => list.current?.scrollTo({ top: list.current.scrollHeight })}>有新消息 ↓</PixelButton></div>}
    {stale && <p role="status" data-testid="global-stale" className="m-0 px-3 py-1 text-xs text-danger">网络不稳，上面的消息可能不是最新，正在重试。</p>}
    {notice && !selected && <p role="status" className="px-3 text-xs text-muted">{notice}</p>}
    <form onSubmit={event => { event.preventDefault(); if (relations) void send() }}
      className="grid gap-1 border-t border-line p-2">
      <div className="flex gap-1.5">
        <input data-testid="global-input" aria-label="全服消息" value={draft} disabled={!data || !!limits}
          enterKeyHint="send" placeholder={touch ? '对全服说点什么…' : '对全服说点什么… Enter 发送'} onChange={event => edit(event.target.value)}
          onKeyDown={event => {
            // 与私聊一致：Esc 放下输入框，方向键就又能走路，草稿留着。
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.stopPropagation()
            event.currentTarget.blur()
          }}
          className="min-w-0 flex-1 rounded-control border-2 border-edge/30 bg-field px-2 py-1.5 text-sm text-text" />
        <PixelButton type="submit" data-testid="global-send" tone="primary" pending={command.kind === 'submitting'}
          disabled={invalid || !data || !relations || !!limits || remaining > 0}>发送</PixelButton>
      </div>
      {note && <p data-testid="global-note" role="status" className="m-0 text-[11px] text-muted">{note}</p>}
    </form>
  </div>
}
