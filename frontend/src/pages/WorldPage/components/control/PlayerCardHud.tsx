import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { LogoutAPI } from '@/apis/identity/sessions/LogoutAPI'
import type { Timestamp } from '@/apis/system/objects/Timestamp'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { Tile } from '@/apis/world/objects/Tile'
import type { Mp } from '@/apis/world/objects/avatars/Mp'
import type { SceneId } from '@/apis/world/objects/campus/SceneId'
import type { SessionState } from '@/app/session/SessionState'
import { expireSession, getSessionVersion, isAccount, retrySession, setSession } from '@/app/session/sessionStore'
import { verifySession } from '@/app/session/useLoadSession'
import { pixelPrimaryClass } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { SpriteFace } from '@/features/profile/components/SpriteFace'
import { useCards } from '@/features/profile/stores/cardStore'
import { usePlayerNames } from '@/features/profile/usePlayerNames'
import { InviteFriend } from '@/features/social/InviteFriend'
import { sceneName } from '@/features/world/functions/sceneName'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import type { CommandState } from '@/platform/async/CommandState'
import { useMediaQuery } from '@/platform/browser/useMediaQuery'
import { usePanelFoot } from '../../hooks/usePanelFoot'
import { useSkyLabel } from '../../hooks/useSkyLabel'
import type { WorldControl } from '../../objects/WorldControl'

function CooldownLine({ until }: { until: Timestamp }) {
  const deadline = Date.parse(until)
  const [now, setNow] = useState(Date.now)
  const seconds = Math.ceil((deadline - now) / 1000)
  useLayoutEffect(() => {
    if (seconds <= 0) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(1, deadline - Date.now() - (seconds - 1) * 1000))
    return () => window.clearTimeout(timer)
  }, [seconds, deadline])
  if (seconds <= 0) return null
  return <p data-testid="hud-cooldown" role="status" className="rounded-[3px] border border-hp/40 bg-hp/10 px-2 py-0.5 text-hp-new">
    社交冷却 <span className="tabular-nums">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span> · 仍可走动
  </p>
}

function Gauge({ name, value, max }: { name: 'HP' | 'MP'; value: number | null; max: number | undefined }) {
  const measured = value !== null && max !== undefined && max > 0
  const amount = measured ? Math.min(max, Math.max(0, value)) : 0
  const percent = measured ? 100 * amount / max : 0
  const hp = name === 'HP'
  return <div className="flex items-center gap-1.5 font-hud text-[11px]">
    <span className={'w-5 font-bold ' + (hp ? 'text-hp' : 'text-mp')}>{name}</span>
    <div role="progressbar" data-testid={hp ? 'hp-bar' : 'mp-bar'} aria-label={name}
      aria-valuemin={0} aria-valuemax={max} aria-valuenow={measured ? amount : undefined}
      aria-valuetext={measured ? Math.floor(value) + ' / ' + max : '暂无读数'}
      className="h-2.5 flex-1 overflow-hidden rounded-[2px] border border-edge bg-raise-2">
      <div className={hp ? 'h-full bg-hp' : 'h-full bg-mp transition-[width] duration-300 motion-reduce:transition-none'}
        style={{ width: percent + '%' }} />
    </div>
    <span data-testid={hp ? 'hp-value' : 'mp-value'} className="min-w-12 text-right tabular-nums">
      {value === null ? '—' : Math.floor(value)}/{max ?? '—'}
    </span>
  </div>
}

function SkyLabel() {
  return <span className="ml-auto shrink-0">{useSkyLabel()}</span>
}

// 谁在控制角色：人类操控、Agent 托管、旁观（另一窗口在操控）或尚未连接。
function controlLabel(control: WorldControl): { text: string; tone: 'human' | 'agent' | 'idle' } {
  if (!control.delegation) return { text: '连接中…', tone: 'idle' }
  // 托管中途由本人接手：写明此刻是谁在走，不与下方的「Agent 已暂停」互相矛盾。
  if (control.delegation === 'Agent') return { text: control.canTravel ? '暂由你操控' : 'Agent 托管', tone: 'agent' }
  if (control.role === 'Monitor') return { text: '人类模式 · 旁观', tone: 'idle' }
  return { text: '人类模式', tone: 'human' }
}

const chip = {
  human: 'border-human/60 bg-human/10 text-human',
  agent: 'border-agent/60 bg-agent/10 text-agent',
  idle: 'border-line bg-raise text-muted'
}
const navLink = 'flex min-h-9 items-center gap-1 rounded-[3px] px-1.5 text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold'
const portrait = 'size-11 rounded-[2px] bg-raise-2 @max-[640px]:size-10 [@media(max-height:480px)]:size-8'
// 图标在上、两字在下，与快捷栏同一种格子；最窄的卡片里每格也有 44px。
const entry = 'flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[3px] text-[11px] leading-none whitespace-nowrap text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold'

export function PlayerCardHud({ session, rules, control, place, mp, cooldownUntil }: {
  session: SessionState
  rules: GameRules | null
  control: WorldControl
  /** 画面上停着的地方。断线时用它，位置那一行不忽隐忽现。 */
  place: { scene: SceneId; tile: Tile } | null
  mp: Mp | null
  cooldownUntil: Timestamp | null
}) {
  const account = session.kind === 'signedIn' ? session.actor.account : null
  const id = account?.id
  const ids = useMemo(() => id ? [id] : [], [id])
  usePlayerNames(ids)
  const cards = useCards()
  const route = useLiveWorldSelect(live => live.accountId === id ? live.self?.route : undefined)
  const mine = id ? cards.get(id) : null
  const face = mine?.kind === 'known' ? mine.card.face : null
  const [logout, setLogout] = useState<CommandState<void>>({ kind: 'idle' })
  const locked = useRef(false)
  const version = getSessionVersion()
  // 手指容易碰错旁边的「指南」。触屏上第一下只是问一声，几秒不理就当没按过。
  const touch = useMediaQuery('(pointer: coarse)')
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setLeaving(false), 4000)
    return () => window.clearTimeout(timer)
  }, [leaving])
  async function signOut() {
    if (locked.current || !id || !isAccount(id, version)) return
    if (touch && !leaving && logout.kind !== 'failed') { setLeaving(true); return }
    setLeaving(false)
    locked.current = true
    setLogout({ kind: 'submitting' })
    const result = await new LogoutAPI().send()
    if (!isAccount(id, version)) return
    if (result.kind === 'succeeded') { setSession({ kind: 'anonymous' }); return }
    if (expireSession(result.failure, id, version)) return
    if (result.failure.kind === 'transport') await verifySession()
    if (isAccount(id, version)) { locked.current = false; setLogout(result) }
  }
  const { avatar } = control
  const panel = usePanelFoot('--card-foot', id)
  const at = avatar ?? place
  const label = controlLabel(control)
  const position = 'hud-scale absolute left-3 top-3 z-10'
  if (!account) {
    return <PixelPanel className={position + ' flex items-center gap-2 p-2 text-sm'} data-testid="player-card">
      {session.kind === 'failed' ? <button type="button" className="px-2 py-1 underline" onClick={retrySession}>连接失败，重试</button>
        : session.kind === 'loading' ? <span role="status" className="px-2">连接中…</span> : <>
          <Link to="/login" data-testid="hud-login-link" className={pixelPrimaryClass + ' min-h-10 px-4'}>登录</Link>
          <Link to="/register" data-testid="hud-register-link" className={navLink + ' min-h-10'}>注册</Link>
          <Link to="/welcome" data-testid="hud-guide" className={navLink + ' min-h-10'}>新手指南</Link>
        </>}
    </PixelPanel>
  }
  return <PixelPanel ref={panel} data-testid="player-card" className={position + ' w-[288px] max-w-[calc(100%-24px)] p-2 @max-[640px]:w-[236px] @max-[340px]:max-w-[calc(100%-104px)]'}>
    <div className="flex items-start gap-2">
      <div className={'relative shrink-0 rounded-[4px] border-2 p-0.5 ' + (label.tone === 'agent' ? 'border-agent' : 'border-edge')}>
        {face ? <SpriteFace skinId={face.skinId} className={portrait} /> : <div className={portrait} aria-label="像素头像" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm leading-5 font-bold">{face?.displayName ?? account.handle}</div>
        <div className="truncate text-[11px] leading-4 text-muted [@media(max-height:480px)]:hidden">@<span data-testid="session-label">{account.handle}</span></div>
        <span data-testid="mode-label" data-delegation={control.delegation}
          title={label.tone === 'human' ? '你自己操控时，不会被别人驱赶' : undefined}
          className={'mt-0.5 inline-flex items-center gap-1 rounded-[3px] border px-1.5 text-[11px] leading-[18px] font-bold ' + chip[label.tone]}>
          <PixelIcon name={label.tone === 'agent' ? 'agent' : 'people'} className="size-2.5" />{label.text}
        </span>
      </div>
    </div>
    <div className="mt-1.5 grid gap-1 text-xs">
      {cooldownUntil && <CooldownLine key={cooldownUntil} until={cooldownUntil} />}
      {avatar?.controller.kind === 'Agent' && <Gauge name="HP" value={avatar.controller.hp} max={rules?.hpMax} />}
      <Gauge name="MP" value={mp} max={rules?.mpMax} />
      {at && <p className="m-0 flex items-baseline gap-1.5 text-[11px] text-muted">
        <b className="truncate text-xs text-text">{sceneName(at.scene)}</b>
        <span data-testid="hud-tile" className="font-hud text-[10px] tabular-nums @max-[640px]:hidden">({at.tile.x}, {at.tile.y})</span>
        {route ? <span data-testid="move-target" className="ml-auto shrink-0 tabular-nums">还有 {route.remaining} 步</span>
          : <SkyLabel />}
      </p>}
    </div>
    {/* 入口始终摆在外面：窗口再小也不收进菜单。 */}
    <nav aria-label="玩家名片" className="-mx-1 -mb-1 mt-1.5 flex items-stretch border-t-2 border-dotted border-line pt-1">
      <Link to="/me/card" data-testid="hud-my-card" className={entry}><PixelIcon name="card" className="size-3.5" />名片</Link>
      <Link to="/people" data-testid="hud-people" className={entry}><PixelIcon name="people" className="size-3.5" />同学</Link>
      <Link to="/me/agent" data-testid="hud-my-agent" className={entry}><PixelIcon name="agent" className="size-3.5" />Agent</Link>
      <InviteFriend placement="world" />
      <Link to="/welcome" data-testid="hud-guide" className={entry}><PixelIcon name="guide" className="size-3.5" />指南</Link>
      <button type="button" data-testid="hud-logout" onClick={signOut} disabled={logout.kind === 'submitting'}
        className={entry + ' cursor-pointer disabled:cursor-wait' + (leaving ? ' bg-danger/10 font-bold text-danger!' : '')}>
        <PixelIcon name="exit" className="size-3.5" />
        {logout.kind === 'failed' ? <span role="alert" className="text-danger">重试登出</span> : logout.kind === 'submitting' ? '登出中' : <span aria-live="polite">{leaving ? '再点一下' : '登出'}</span>}
      </button>
    </nav>
  </PixelPanel>
}
