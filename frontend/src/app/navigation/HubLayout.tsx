import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { SkinIdSchema } from '../../apis/profile/objects/skins/SkinId'
import { pixelPrimaryClass } from '../../components/ui/PixelButton'
import { PixelIcon, type PixelIconName } from '../../components/ui/PixelIcon'
import { useAsks } from '../../features/agent/askStore'
import { unreadText } from '../../features/chat/functions/unreadText'
import type { DockView } from '../../features/chat/objects/DockView'
import { AvatarTile } from '../../features/profile/components/AvatarTile'
import { useCards } from '../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../features/profile/usePlayerNames'
import { InviteFriend } from '../../features/social/InviteFriend'
import { pendingInvites } from '../../features/social/functions/invitation'
import { useSocial } from '../../features/social/socialStore'
import { useLiveWorldSelect } from '../../features/world/stores/liveWorldStore'
import { useSession } from '../session/sessionStore'
import { AgentOnDuty } from './AgentOnDuty'
import type { HomeTarget } from './HomeTarget'

const defaultSkin = SkinIdSchema.parse('default')
type HubSection = DockView | 'agent' | 'card' | 'people'
type Props = {
  active: HubSection
  children: ReactNode
  onHomeView?: (view: DockView) => void
}

const HOME: ReadonlyArray<{ view: DockView; label: string; icon: PixelIconName }> = [
  { view: 'list', label: '消息', icon: 'mail' },
  { view: 'contacts', label: '通讯录', icon: 'contacts' },
  { view: 'requests', label: '请求', icon: 'bell' }
]
const PAGES: ReadonlyArray<{ section: HubSection; to: string; label: string; short: string; icon: PixelIconName }> = [
  { section: 'agent', to: '/me/agent', label: '我的 Agent', short: 'Agent', icon: 'agent' },
  { section: 'card', to: '/me/card', label: '我的名片', short: '名片', icon: 'card' },
  { section: 'people', to: '/people', label: '找同学', short: '同学', icon: 'people' }
]

// 横放的手机很矮：各行收紧，「返回世界」贴住下沿，不用滚动就看得见。
// 手机上与世界里的快捷栏同一种格子：图标在上、短名在下，八格排成一行。
const cell = 'max-md:relative max-md:h-12 max-md:min-w-0 max-md:flex-1 max-md:flex-col max-md:justify-center max-md:gap-1 max-md:px-0 max-md:text-[11px] max-md:leading-none max-md:whitespace-nowrap '
const item = 'flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text md:[@media(max-height:480px)]:h-8 ' + cell
  + 'aria-[current=page]:bg-gold/30 aria-[current=page]:font-bold aria-[current=page]:text-text aria-[current=page]:shadow-[inset_3px_0_0_var(--color-human)] max-md:aria-[current=page]:shadow-[inset_0_-3px_0_var(--color-human)]'

function Badge({ count, agent = false }: { count: number; agent?: boolean }) {
  if (count <= 0) return null
  return <span className={'ml-auto min-w-5 rounded-[3px] px-1 text-center text-[10px] font-bold leading-[18px] tabular-nums max-md:absolute max-md:top-0.5 max-md:left-1/2 max-md:ml-1.5 max-md:min-w-4 max-md:leading-4 ' + (agent ? 'bg-mp-new text-on-human' : 'bg-hp text-on-human')}>{unreadText(count)}</span>
}

export function HubLayout({ active, children, onHomeView }: Props) {
  const session = useSession()
  const account = session.kind === 'signedIn' ? session.actor.account : null
  usePlayerNames(account && active !== 'card' ? [account.id] : [])
  const cards = useCards()
  const me = account ? cards.get(account.id) : undefined
  const myCard = me?.kind === 'known' ? me.card : null
  const asks = useAsks()
  const { inboxState, relationState } = useSocial()
  const unread = inboxState.kind === 'ready'
    ? inboxState.data.reduce((sum, entry) => sum + (entry.channel.kind === 'Direct' ? entry.unread : 0), 0) : 0
  const pending = relationState.kind === 'ready' ? pendingInvites(relationState.data.incoming, Date.now()).length : 0
  const onDuty = useLiveWorldSelect(state => state.accountId === account?.id &&
    state.connection.kind === 'live' && state.connection.view === 'home' && state.gate?.presence.delegation === 'Agent')

  return (
    <div data-testid="hub" className="hud-scale grid h-full grid-cols-[224px_minmax(0,1fr)] bg-ground max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <nav aria-label="主导航" className="flex min-h-0 flex-col gap-1 overflow-y-auto border-r-2 border-edge bg-panel-solid p-3 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:gap-0.5 max-md:overflow-visible max-md:border-r-0 max-md:border-b-2 max-md:px-1.5 max-md:py-1 max-md:pt-[max(4px,env(safe-area-inset-top))] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-gold">
        <div className="mb-2 flex items-center gap-2.5 rounded-panel border border-edge/20 bg-raise p-2 max-md:hidden md:[@media(max-height:480px)]:p-1">
          <AvatarTile skinId={myCard?.face.skinId ?? defaultSkin} size="sm" />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{myCard?.face.displayName ?? account?.handle ?? '未登录'}</div>
            <small className="block truncate text-xs text-muted">{account ? '@' + account.handle : '登录后就能认识大家'}</small>
          </div>
        </div>
        {account && HOME.map(({ view, icon, label }) => {
          const count = view === 'list' ? unread : view === 'requests' ? pending : 0
          const current = active === view ? 'page' : undefined
          const content = <><PixelIcon name={icon} />{label}<Badge count={count} /></>
          return onHomeView
            ? <button key={view} type="button" data-testid={'home-nav-' + view} aria-current={current}
                className={item} onClick={() => onHomeView(view)}>{content}</button>
            : <Link key={view} to="/home" state={{ view } satisfies HomeTarget} data-testid={'home-nav-' + view}
                aria-current={current} className={item}>{content}</Link>
        })}
        {account && <div className="my-1.5 h-0.5 shrink-0 bg-edge/15 max-md:hidden md:[@media(max-height:480px)]:my-0.5" aria-hidden="true" />}
        {account && PAGES.map(({ to, section, icon, label, short }) => (
          <Link key={to} to={to} aria-current={active === section ? 'page' : undefined} className={item}>
            <PixelIcon name={icon} /><span className="max-md:hidden">{label}</span><span className="md:hidden">{short}</span>
            {section === 'agent' && <Badge count={asks.length} agent />}
          </Link>
        ))}
        {account && <InviteFriend placement="home" />}
        <div className={'mt-auto grid min-w-0 shrink-0 gap-2 rounded-panel p-3 max-md:contents md:sticky md:bottom-0 md:[@media(max-height:480px)]:p-1.5 ' + (onDuty
          ? 'border-2 border-agent/50 bg-[#efe8e3]'
          : 'border-2 border-dashed border-edge/25 bg-[#e9efd9]')}>
          {onDuty && account
            ? <div className="min-w-0 max-md:order-last max-md:basis-full max-md:px-1.5 max-md:pb-0.5"><AgentOnDuty me={account.id} /></div>
            : <p className="text-xs text-muted max-md:hidden md:[@media(max-height:480px)]:hidden">圈聊需要人在圈里。进入世界，走进圈就能发言。</p>}
          <Link to="/" data-testid="home-enter-world" className={pixelPrimaryClass + ' min-h-10! max-md:min-h-11! max-md:min-w-0 max-md:flex-1 max-md:flex-col max-md:gap-1! max-md:px-0! max-md:text-[11px]! max-md:leading-none!'}>
            <PixelIcon name="world" /><span><span className="max-md:hidden">返回</span>世界</span>
          </Link>
        </div>
      </nav>
      <div className="min-h-0 min-w-0 overflow-y-auto">{children}</div>
    </div>
  )
}
