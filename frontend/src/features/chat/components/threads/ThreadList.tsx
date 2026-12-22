import { useSyncExternalStore } from 'react'
import type { AccountId } from '../../../../apis/identity/objects/AccountId'
import type { Circle } from '../../../../apis/social/objects/circles/Circle'
import type { InboxEntry } from '../../../../apis/chat/objects/apiTypes/InboxEntry'
import { getSessionVersion } from '../../../../app/session/sessionStore'
import { PixelButton } from '../../../../components/ui/PixelButton'
import { PixelIcon } from '../../../../components/ui/PixelIcon'
import { describeFailure } from '../../../../platform/http/describeFailure'
import { SpriteFace } from '../../../profile/components/SpriteFace'
import { pendingInvites } from '../../../social/functions/invitation'
import { useSocial } from '../../../social/socialStore'
import { openThread, showDockView, useChat } from '../../chatStore'
import { draftRevision, draftsOf, subscribeDrafts } from '../../draftStore'
import { authorLabel } from '../../functions/messageText'
import { threadSections } from '../../functions/threadSections'
import { unreadText } from '../../functions/unreadText'
import { peerFrom, useChatNames } from '../../hooks/useChatNames'
import { useNow } from '../../hooks/useNow'

type Props = { me: AccountId; handle: string; nearby: readonly Circle[]; refresh: () => void }

function timeLabel(iso: string, now: number) {
  const ms = now - Date.parse(iso)
  if (ms < 60_000) return '刚刚'
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + ' 分钟'
  if (ms < 86_400_000) return new Date(iso).toLocaleTimeString('zh-CN', {hour:'2-digit',minute:'2-digit'})
  return new Date(iso).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})
}
const labels = { mention:'@我', nearby:'附近 · 你所在与看得见的圈', unread:'未读', recent:'最近 24 小时' }
export function ThreadList({me,handle,nearby,refresh}: Props): React.JSX.Element {
  const {inboxState, inbox, relations} = useSocial()
  const {open,histories} = useChat()
  useSyncExternalStore(subscribeDrafts, draftRevision)
  const drafts = draftsOf(me, getSessionVersion())
  const now = useNow(!!inbox.length || !!relations?.incoming.length, 15000)
  const requests = pendingInvites(relations?.incoming ?? [], now).length
  const friends = new Map(relations?.friends.map(f => [f.conversation, f]))
  const circles = new Map(relations?.circles.map(c => [c.conversation, c]))
  const groups = new Map(relations?.groups.map(g => [g.conversation, g]))
  const peerOf = (entry: InboxEntry) => friends.get(entry.conversation)?.other ?? peerFrom(me,entry,histories.get(entry.conversation))
  const ids: AccountId[] = []
  for (const row of inbox) {
    const peer = peerOf(row)
    if (peer) ids.push(peer)
    if (row.last?.author.kind === 'Player') ids.push(row.last.author.id)
  }
  const {nameOf,cardOf,systemOf} = useChatNames(ids)

  function row(entry: InboxEntry, mention: boolean) {
    const {conversation:id, last, unread, channel} = entry
    const direct = channel.kind === 'Direct'
    const friend = friends.get(id)
    const peer = peerOf(entry)
    const circle = circles.get(id)
    const group = groups.get(id)
    const expired = direct && (!friend || (friend.tier.kind === 'Temporary' && Date.parse(friend.tier.expiresAt) <= now))
    const title = circle?.name ?? group?.name ?? (peer ? nameOf(peer)
      : direct ? '已过期的私聊' : channel.kind === 'InCircle' ? '已消散的圈' : '群聊')
    const kind = direct ? (expired ? '已过期' : '私聊') : channel.kind === 'InCircle'
      ? (!circle || circle.phase.kind === 'Dissolved' ? '已消散' : '圈') : (group?.phase.kind === 'Dissolved' ? '已解散' : '群')
    const skin = peer && cardOf(peer)?.face.skinId
    // 正开着的那段，草稿就在眼前，不必再提。
    const draft = open === id ? '' : drafts.get(id)?.draft.trim()
    const color = direct ? 'bg-human' : channel.kind === 'InCircle' ? 'bg-settled' : 'bg-mp-new'
    return <button type="button" key={id} data-testid="conversation-item" data-conversation={id}
      data-channel={channel.kind} aria-pressed={open === id} onClick={() => openThread(id, 'list')}
      className={`flex w-full min-w-0 items-center gap-2.5 rounded-control border border-transparent px-2 py-1.5 text-left hover:bg-raise aria-pressed:border-edge/40 aria-pressed:bg-gold/25 ${expired ? 'opacity-60' : ''}`}>
      {skin ? <SpriteFace skinId={skin} className="h-9 w-9 rounded-[3px] border border-edge/30 bg-raise" /> :
        <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-[3px] border border-edge/40 text-sm font-bold text-on-human ${color}`}>{Array.from(title)[0]}</span>}
      <span className="grid min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          {last && <time className="ml-auto shrink-0 text-[10px] text-muted" dateTime={last.sentAt}>{timeLabel(last.sentAt, now)}</time>}
        </span>
        <small className="truncate text-xs text-muted">{draft ? <span data-testid="conversation-draft"><span className="font-bold text-danger">草稿</span> {draft}</span> : <>{kind} · {!last ? '还没有消息' :
          last.author.kind === 'System' ? systemOf(last.body)
            : <><span className={last.author.via === 'Agent' ? 'text-agent' : 'text-human'}>{authorLabel(last.author)}</span> {last.author.id === me ? '我' : nameOf(last.author.id)}：{last.body}</>}</>}</small>
      </span>
      <span data-testid="conversation-unread" aria-label={`未读 ${unread} 条`}
        className={!unread ? 'sr-only' : direct || mention
          ? `min-w-5 shrink-0 rounded-[3px] px-1 text-center text-[10px] font-bold leading-[18px] ${mention ? 'bg-mp-new text-on-human' : 'bg-hp text-on-human'}`
          : 'h-2 w-2 shrink-0 bg-muted text-[0px]'}>
        {mention && unread ? '@' : ''}{unreadText(unread)}
      </span>
    </button>
  }

  return <nav aria-label="聊天会话" className="min-h-0 flex-1 overflow-y-auto border-t border-line px-2 py-1 text-sm">
    {requests > 0 && <button type="button" data-testid="chat-requests" onClick={() => showDockView('requests')}
      className="mx-1 my-2 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-control border-2 border-human/40 bg-human/10 px-3 py-2 text-left text-xs hover:bg-human/20">
      <PixelIcon name="bell" className="h-3.5 w-3.5 text-human" />需要你处理的请求有 {requests} 个<span className="ml-auto">→</span>
    </button>}
    {(inboxState.kind === 'loading' || inboxState.kind === 'idle') && <p role="status" className="p-4 text-muted">正在读取消息…</p>}
    {inboxState.kind === 'failed' && <p role="alert" className="p-3 text-danger">{describeFailure(inboxState.failure)} <PixelButton onClick={refresh}>重试</PixelButton></p>}
    {(inboxState.kind === 'empty' || (inboxState.kind === 'ready' && !inbox.length)) &&
      <div className="grid justify-items-center gap-2 px-4 py-10 text-center text-xs text-muted">
        <PixelIcon name="chat" className="h-6 w-6 opacity-60" />
        <p className="text-sm font-medium text-text">还没有人和你说话</p>
        <p className="max-w-60 leading-5 text-balance">在园子里走近一个人，点「搭话」。人多的地方，也可以画个圈一起聊。</p>
      </div>}
    {threadSections(inbox,nearby,handle,now).map(section => section.kind === 'older'
      ? <details key="older" className="py-1" open={inbox.length <= 8}>
          <summary className="cursor-pointer rounded-control px-2 py-1.5 text-xs text-muted hover:bg-raise">更早的会话 · {section.entries.length} 个</summary>
          {section.entries.map(entry => row(entry,false))}
        </details>
      : <div key={section.kind} className="grid grid-cols-1 gap-0.5 py-1">
          <h3 className="px-2 pt-1 text-[11px] font-medium tracking-wide text-muted">{labels[section.kind]}</h3>
          {section.entries.map(entry => row(entry,section.kind === 'mention'))}
        </div>)}
  </nav>
}
