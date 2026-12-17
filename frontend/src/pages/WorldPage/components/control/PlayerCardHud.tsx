import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { LogoutAPI } from '@/apis/identity/sessions/LogoutAPI'
import type { Timestamp } from '@/apis/system/objects/Timestamp'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { Mp } from '@/apis/world/objects/avatars/Mp'
import type { SessionState } from '@/app/session/SessionState'
import { expireSession, getSessionVersion, isAccount, retrySession, setSession } from '@/app/session/sessionStore'
import { verifySession } from '@/app/session/useLoadSession'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { SpriteFace } from '@/features/profile/components/SpriteFace'
import { useCards } from '@/features/profile/stores/cardStore'
import { usePlayerNames } from '@/features/profile/usePlayerNames'
import { InviteFriend } from '@/features/social/InviteFriend'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import type { CommandState } from '@/platform/async/CommandState'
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
  return <p data-testid="hud-cooldown" role="status" className="rounded-md bg-hp/15 px-2 py-1 text-hp-new">
    社交冷却 {Math.floor(seconds / 60)} 分 {seconds % 60} 秒（仍可走动）
  </p>
}

function Gauge({ name, value, max }: { name: 'HP' | 'MP'; value: number | null; max: number | undefined }) {
  const measured = value !== null && max !== undefined && max > 0
  const amount = measured ? Math.min(max, Math.max(0, value)) : 0
  const percent = measured ? 100 * amount / max : 0
  const hp = name === 'HP'
  return <div className="flex items-center gap-1.5 font-hud text-[11px]">
    <span className="w-5 text-muted">{name}</span>
    <div role="progressbar" data-testid={hp ? 'hp-bar' : 'mp-bar'} aria-label={name}
      aria-valuemin={0} aria-valuemax={max} aria-valuenow={measured ? amount : undefined}
      aria-valuetext={measured ? Math.floor(value) + ' / ' + max : '暂无读数'}
      className="h-2 flex-1 overflow-hidden rounded bg-ground ring-1 ring-line">
      <div className={hp ? 'h-full bg-hp' : 'h-full bg-mp-new transition-[width] duration-300'}
        style={{ width: percent + '%' }} />
    </div>
    <span data-testid={hp ? 'hp-value' : 'mp-value'} className="text-right">
      {value === null ? '—' : Math.floor(value)}/{max ?? '—'}
    </span>
  </div>
}

const hudLink = 'flex items-center gap-1 rounded-md px-1 py-1 text-muted hover:bg-raise hover:text-text'
export function PlayerCardHud({ session, rules, control, mp, cooldownUntil }: {
  session: SessionState
  rules: GameRules | null
  control: WorldControl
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
  async function signOut() {
    if (locked.current || !id || !isAccount(id, version)) return
    locked.current = true
    setLogout({ kind: 'submitting' })
    const result = await new LogoutAPI().send()
    if (!isAccount(id, version)) return
    if (result.kind === 'succeeded') { setSession({ kind: 'anonymous' }); return }
    if (expireSession(result.failure, id, version)) return
    if (result.failure.kind === 'transport') await verifySession()
    if (isAccount(id, version)) { locked.current = false; setLogout(result) }
  }
  const { avatar, delegation } = control
  const agent = (avatar?.controller.kind ?? delegation) === 'Agent'
  const position = 'absolute left-3 top-3 z-10'
  if (!account) {
    return <PixelPanel className={position + ' flex items-center gap-3 p-3 text-xs'} data-testid="player-card">
      {session.kind === 'failed' ? <button type="button" onClick={retrySession}>连接失败，重试</button>
        : session.kind === 'loading' ? <span role="status">连接中…</span> : <>
          <Link to="/login" data-testid="hud-login-link" className="rounded-lg bg-human px-3 py-2 font-bold text-ground">登录</Link>
          <Link to="/register" data-testid="hud-register-link">注册</Link>
          <Link to="/welcome" data-testid="hud-guide">新手指南</Link>
        </>}
    </PixelPanel>
  }
  return <PixelPanel data-testid="player-card" className={position + ' w-[268px] max-w-[calc(100%-24px)] p-2.5 max-sm:w-[232px] max-sm:p-2'}>
    <div className="flex items-center gap-2">
      {face ? <SpriteFace skinId={face.skinId} className={'size-11 shrink-0 rounded-[10px] ring-2 ' +
        (agent ? 'ring-agent/60' : 'ring-human/50')} /> :
        <div className="size-11 shrink-0 rounded-[10px] bg-raise" aria-label="像素头像" />}
      <div className="min-w-0 flex-1">
        {face && <div className="truncate text-sm leading-4 font-bold">{face.displayName}</div>}
        <div className="truncate text-xs text-muted">@<span data-testid="session-label">{account.handle}</span></div>
        <span data-testid="mode-label" data-delegation={delegation}
          className={'inline-block rounded-full px-1.5 text-[11px] leading-[18px] ' +
            (agent ? 'bg-agent/20 text-[#e39be7]' : 'bg-human/15 text-human')}>
          {!delegation ? '连接中…' : agent ? '● Agent 托管' : '● 人类模式'}
        </span>
      </div>
      <button type="button" data-testid="hud-logout" onClick={signOut} disabled={logout.kind === 'submitting'}
        className="shrink-0 self-start rounded-md px-1 py-1 text-[11px] text-muted hover:bg-raise hover:text-text">
        {logout.kind === 'failed' ? <span role="alert">登出失败，重试</span> : logout.kind === 'submitting' ? '登出中…' : '登出'}
      </button>
    </div>
    <div className="mt-1 grid gap-1 text-xs">
      {cooldownUntil && <CooldownLine key={cooldownUntil} until={cooldownUntil} />}
      {avatar && <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
        <span data-testid="hud-tile">({avatar.tile.x}, {avatar.tile.y})</span>
        {avatar.controller.kind === 'Human' && <span data-testid="hp-immune">人类操控时不会被驱赶</span>}
      </div>}
      {avatar?.controller.kind === 'Agent' && <Gauge name="HP" value={avatar.controller.hp} max={rules?.hpMax} />}
      {avatar && route && <span data-testid="move-target" className="text-xs text-muted">
        ({route.target.x}, {route.target.y}) · 还剩 {route.remaining} 步
      </span>}
      <Gauge name="MP" value={mp} max={rules?.mpMax} />
    </div>
    <nav aria-label="玩家名片" className="-mx-1 mt-1 flex flex-wrap items-center justify-between border-t border-line pt-1 text-[11px]">
      <Link to="/me/card" data-testid="hud-my-card" className={hudLink}><PixelIcon name="card" className="size-3" />名片</Link>
      <Link to="/people" data-testid="hud-people" className={hudLink}><PixelIcon name="people" className="size-3" />用户</Link>
      <Link to="/me/agent" data-testid="hud-my-agent" className={hudLink}><PixelIcon name="agent" className="size-3" />Agent</Link>
      <InviteFriend placement="world" />
      <Link to="/welcome" data-testid="hud-guide" className={hudLink}>指南</Link>
    </nav>
  </PixelPanel>
}
