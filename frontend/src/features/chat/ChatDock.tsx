import { Link } from 'react-router'
import type { AccountId } from '../../apis/identity/objects/AccountId'
import type { Circle } from '../../apis/social/objects/circles/Circle'
import { useSession } from '../../app/session/sessionStore'
import { PixelButton, pixelButtonClass, pixelPrimaryClass } from '../../components/ui/PixelButton'
import { PixelIcon } from '../../components/ui/PixelIcon'
import { AskCards } from '../agent/AskCards'
import { pendingInvites } from '../social/functions/invitation'
import { useSocial } from '../social/socialStore'
import { setChatExpanded, setGlobalChat, showDockView, useChat } from './chatStore'
import { RequestsView } from './components/RequestsView'
import { Contacts } from './components/contacts/Contacts'
import { ThreadList } from './components/threads/ThreadList'
import { ThreadView } from './components/threads/ThreadView'
import { unreadText } from './functions/unreadText'
import type { ConversationController } from './objects/ConversationController'

type Shared = {
  conversation: ConversationController
  refresh: () => void
}
type Props = Shared & (
  | { variant: "home"; accountId: AccountId; globalChat?: never; nearby?: never }
  | { variant: "world"; accountId: AccountId | null; globalChat: React.ReactNode; nearby: readonly Circle[] }
)
export const DOCK_WIDTH_PX = 360
const labels = { list:'消息', contacts:'通讯录', requests:'请求' }
const count = 'min-w-5 rounded-[3px] bg-hp px-1 text-center text-[11px] font-bold leading-[18px] text-on-human tabular-nums'
const small = 'min-h-7! px-2! text-xs! aria-pressed:bg-raise-2! dock-over:min-h-10! dock-over:min-w-10! pointer-coarse:min-h-10! pointer-coarse:min-w-10!'

export function ChatDock(props: Props): React.JSX.Element {
  const chat = useChat()
  const session = useSession()
  const {inbox, inboxState, relations} = useSocial()
  const quiet = inboxState.kind === 'empty' || (inboxState.kind === 'ready' && !inbox.length)
  const {accountId: me, refresh, conversation} = props
  const page = props.variant === 'home'
  const expanded = page || (chat.expanded && me !== null)
  const global = !page && chat.global
  const contacts = chat.view === 'contacts'
  const requests = chat.view === 'requests'
  const unread = inbox.reduce((count, row) => count + row.unread, 0)
  const pending = pendingInvites(relations?.incoming ?? [], Date.now()).length
  const handle = session.kind === 'signedIn' ? session.actor.account.handle : ''
  const list = me && (contacts ? <Contacts me={me} refresh={refresh} />
    : <ThreadList me={me} handle={handle} nearby={props.nearby ?? []} refresh={refresh} />)
  const thread = me && chat.open && <ThreadView key={chat.open} id={chat.open} me={me}
    conversation={conversation} refresh={refresh} />

  return <section data-testid="chat-dock" aria-label="聊天" data-expanded={expanded}
    className={page ? 'flex h-full min-h-0 flex-col bg-panel-solid'
      : expanded ? 'hud-scale z-20 flex h-full w-[360px] shrink-0 flex-col border-l-2 border-edge bg-panel-solid dock-over:absolute dock-over:inset-y-0 dock-over:right-0 dock-over:z-40 dock-over:w-full dock-over:max-w-[420px] max-[420px]:border-l-0 dock-over:pt-[env(safe-area-inset-top)] dock-over:pb-[env(safe-area-inset-bottom)]'
      // 收起时只剩 Agent 的请示。放不进操作栏右侧的空当，就叠到操作栏上方；矮屏再让开右侧的小地图。
      : 'hud-scale absolute right-3 bottom-4 z-10 max-h-[60%] max-w-[min(360px,calc(100%-24px))] overflow-y-auto empty:hidden max-[1180px]:bottom-28 max-sm:bottom-[84px] max-[379px]:bottom-[132px]! ' +
        '[@media(max-height:480px)]:bottom-[84px]! [@media(max-height:480px)]:sm:right-[92px]! [@media(max-height:480px)]:sm:max-w-[min(360px,calc(100%-404px))]!'}>
    {/* 窄屏点开会话后，导航和会话标题已说明身在何处，这一行让给聊天内容。 */}
    {expanded && <header className={'flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5 ' + (page && thread && !requests ? 'max-md:sr-only' : '')}>
      <h2 className="flex items-center gap-2 text-sm font-bold">
        {global ? '全服' : page || chat.view !== 'list' ? labels[chat.view] : '聊天'}
        <span data-testid="chat-unread-total" aria-label={`未读 ${unread} 条`}
          className={unread && !(page && requests) ? count : 'sr-only'}>{unreadText(unread)}</span>
        {page && requests && pending > 0 && <span aria-label={`待处理 ${pending} 条`} className={count}>{unreadText(pending)}</span>}
      </h2>
      {!page && <div className="flex items-center gap-1.5">
        <PixelButton data-testid="chat-global" className={small} aria-pressed={global} title="全服聊天，仅限真人"
          onClick={() => setGlobalChat(!global)}>{global ? '会话' : '全服'}</PixelButton>
        <PixelButton data-testid="chat-contacts" className={small} aria-pressed={contacts && !global}
          onClick={() => showDockView(contacts && !global ? 'list' : 'contacts')}>{contacts && !global ? '会话' : '通讯录'}</PixelButton>
        <PixelButton data-testid="chat-requests-tab" className={small} aria-pressed={requests && !global}
          onClick={() => showDockView(requests && !global ? 'list' : 'requests')}>
          {requests && !global ? '会话' : <>请求{pending > 0 && <span className="rounded-[3px] bg-hp px-1 text-[10px] font-bold text-on-human">{unreadText(pending)}</span>}</>}
        </PixelButton>
        <Link to="/home" data-testid="chat-home" aria-label="我的社交主页" title="我的社交主页" className={pixelButtonClass + ' ' + small}>
          <PixelIcon name="home" className="h-3.5 w-3.5" />
        </Link>
        <PixelButton aria-label="收起聊天" title="收起聊天" className={small} onClick={() => setChatExpanded(false)}>收起</PixelButton>
      </div>}
    </header>}
    {me && <AskCards className={expanded ? 'shrink-0 px-3 pb-2' : 'pr-1 pb-1'} />}
    {props.variant === 'world' && me && props.globalChat}
    {expanded && me && !global && (requests
      ? <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col"><RequestsView refresh={refresh} /></div>
      : page ? <div className="flex min-h-0 flex-1 border-t border-line md:[&_[data-testid=chat-back]]:hidden">
          <div className={`flex min-h-0 w-full flex-col md:w-[min(340px,42%)] md:shrink-0 md:border-r md:border-line ${thread ? 'max-md:hidden' : ''}`}>{list}</div>
          <div className={`min-h-0 min-w-0 flex-1 flex-col ${thread ? 'flex' : 'hidden md:flex'}`}>
            {/* 宽屏上限住行宽，免得一问一答隔着整块屏幕。 */}
            {thread ? <div className="flex min-h-0 w-full max-w-4xl flex-1 flex-col border-line min-[1500px]:border-r">{thread}</div>
              : <div className="grid flex-1 place-content-center justify-items-center gap-2 p-8 text-center text-sm text-muted">
              <PixelIcon name="chat" className="h-8 w-8 opacity-50" />
              <p className="font-medium text-text">{quiet ? '第一句话，多半是在路上说的' : '选一个会话，接着聊'}</p>
              <small className="max-w-xs text-xs leading-5 text-balance">私聊和永久群在这里随时能聊。圈里的话要人在圈里说，得先走进去。</small>
              {quiet && <span className="mt-2 flex flex-wrap justify-center gap-2">
                <Link to="/" className={pixelPrimaryClass}>去园子里走走</Link>
                <Link to="/people" className={pixelButtonClass}>翻翻同学的名片</Link>
              </span>}
            </div>}
          </div>
        </div> : thread ?? list)}
  </section>
}
