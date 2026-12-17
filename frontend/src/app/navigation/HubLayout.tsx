import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'
import { SkinIdSchema } from '../../apis/profile/objects/skins/SkinId'
import { pixelButtonClass } from '../../components/ui/PixelButton'
import { PixelIcon, type PixelIconName } from '../../components/ui/PixelIcon'
import { useAsks } from '../../features/agent/askStore'
import type { DockView } from '../../features/chat/objects/DockView'
import { SpriteFace } from '../../features/profile/components/SpriteFace'
import { useCards } from '../../features/profile/stores/cardStore'
import { usePlayerNames } from '../../features/profile/usePlayerNames'
import { InviteFriend } from '../../features/social/InviteFriend'
import { useSocial } from '../../features/social/socialStore'
import { useLiveWorldSelect } from '../../features/world/stores/liveWorldStore'
import { useSession } from '../session/sessionStore'
import { AgentOnDuty } from './AgentOnDuty'
import type { HomeTarget } from './HomeTarget'

const defaultSkin = SkinIdSchema.parse('default')
type HubSection = DockView | 'agent' | 'card' | 'people'
type Props = {
  active: HubSection
  title: string
  children: ReactNode
  onHomeView?: (view: DockView) => void
}

const HOME: ReadonlyArray<{ view: DockView; label: string; icon: PixelIconName }> = [
  { view: 'list', label: '消息', icon: 'mail' },
  { view: 'contacts', label: '通讯录', icon: 'contacts' },
  { view: 'requests', label: '请求', icon: 'bell' }
]
const PAGES: ReadonlyArray<{ section: HubSection; to: string; label: string; icon: PixelIconName }> = [
  { section: 'agent', to: '/me/agent', label: '我的 Agent', icon: 'agent' },
  { section: 'card', to: '/me/card', label: '我的名片', icon: 'card' },
  { section: 'people', to: '/people', label: '用户列表', icon: 'people' }
]

const item = 'flex h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-control px-2.5 text-left text-sm text-muted hover:bg-raise hover:text-text max-md:h-8 max-md:gap-1.5 max-md:px-2 max-md:text-xs '
  + 'aria-[current=page]:bg-raise aria-[current=page]:text-text aria-[current=page]:shadow-[inset_2px_0_0_var(--color-human)]'

function Badge({ count, agent = false }: { count: number; agent?: boolean }) {
  if (count <= 0) return null
  return <span className={'ml-auto rounded-full px-1.5 text-[10px] leading-[18px] ' + (agent ? 'bg-mp-new text-ground' : 'bg-hp text-white')}>{count}</span>
}

export function HubLayout({ active, title, children, onHomeView }: Props) {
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
  const pending = relationState.kind === 'ready' ? relationState.data.incoming.length : 0
  const onDuty = useLiveWorldSelect(state => state.accountId === account?.id &&
    state.connection.kind === 'live' && state.connection.view === 'home' && state.gate?.presence.delegation === 'Agent')
  useEffect(() => { document.title = title + ' · 人机共栖' }, [title])

  return (
    <div data-testid="hub" className="grid h-full grid-cols-[224px_minmax(0,1fr)] bg-ground max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <nav aria-label="主导航" className="flex min-h-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel-solid p-3 max-md:max-h-[50dvh] max-md:flex-row max-md:flex-wrap max-md:items-center max-md:border-r-0 max-md:border-b max-md:p-2 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-mp-new">
        <div className="mb-2 flex items-center gap-2.5 rounded-xl bg-raise p-2.5 max-md:hidden">
          <SpriteFace skinId={myCard?.face.skinId ?? defaultSkin} className="size-10 rounded-[10px]" />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{myCard?.face.displayName ?? account?.handle ?? '未登录'}</div>
            <small className="block truncate text-xs text-muted">{account ? '@' + account.handle : '人机共栖社区'}</small>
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
        {account && <div className="my-1.5 h-px bg-line max-md:hidden" aria-hidden="true" />}
        {account && PAGES.map(({ to, section, icon, label }) => (
          <Link key={to} to={to} aria-current={active === section ? 'page' : undefined} className={item}>
            <PixelIcon name={icon} />{label}
            {section === 'agent' && <Badge count={asks.length} agent />}
          </Link>
        ))}
        {account && <InviteFriend placement="home" />}
        <div className={'mt-auto grid min-w-0 gap-2 rounded-xl border p-3 max-md:mt-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:border-0 max-md:bg-none max-md:p-0 ' + (onDuty
          ? 'border-agent/40 bg-[linear-gradient(160deg,rgb(201_100_207/0.20),rgb(79_163_255/0.08))]'
          : 'border-line bg-[linear-gradient(160deg,rgb(87_199_122/0.16),rgb(79_163_255/0.10))]')}>
          {onDuty && account
            ? <AgentOnDuty me={account.id} />
            : <p className="text-xs text-muted max-md:hidden">圈聊需要人在圈里。进入世界，走进圈就能发言。</p>}
          <Link to="/" data-testid="home-enter-world" className={pixelButtonClass + ' bg-human! font-bold! text-[#1d1206]! max-md:px-2.5! max-md:text-xs!'}>
            <PixelIcon name="world" />返回世界
          </Link>
        </div>
      </nav>
      <div className="min-h-0 min-w-0 overflow-y-auto">{children}</div>
    </div>
  )
}
