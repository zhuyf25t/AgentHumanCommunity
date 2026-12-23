import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import type { GameRules } from '@/apis/world/objects/GameRules'
import type { AtlasSnapshot } from '@/apis/world/objects/apiTypes/campus/AtlasSnapshot'
import type { ZoneCount } from '@/apis/world/objects/apiTypes/campus/ZoneCount'
import { PixelButton } from '@/components/ui/PixelButton'
import { ZoneNotes } from './ZoneNotes'
import { zoneState } from './zoneState'

// 片区本身的限制（维护、满员、余额、控制权）用红字说明，其余是等待中的提示。
const blocking = ['维护中', '已满', 'MP 不足', '请先接管角色']

export function EntryCard({ zone, snapshot, rules, reason, wait, busy, error, compact, confirm, close, className, style }: {
  zone: ZoneCount
  snapshot: AtlasSnapshot
  rules: GameRules
  reason: string | null
  /** 还要多少秒 MP 才够进入，够用时为 0。 */
  wait: number
  busy: boolean
  error: string | null
  /** 地方窄：人数并进标题行，余额看上面的玩家卡片，说明和文字处数轮流用一行。 */
  compact: boolean
  confirm: () => void
  close: () => void
  className: string
  style?: CSSProperties | undefined
}) {
  const card = useRef<HTMLDivElement>(null)
  // 选区后焦点落在卡片上：Tab 一下就到“进入”，回车不会误扣费用。
  useLayoutEffect(() => { card.current?.focus({ preventScroll: true }) }, [])
  const state = zoneState(zone)
  const fill = Math.min(100, Math.round(100 * zone.online / zone.capacity))
  const blocked = !busy && reason !== null && blocking.includes(reason)
  const short = snapshot.mp < rules.entryCost
  return <div ref={card} tabIndex={-1} role="dialog" aria-label={'进入' + zone.name} data-testid="atlas-selection" data-compact={compact || undefined} style={style}
    className={'grid rounded-panel border-2 border-edge bg-panel-solid text-sm shadow-[4px_4px_0_rgb(29_47_47/0.35)] outline-none ' + (compact ? 'gap-1.5 p-2 ' : 'gap-2 p-2.5 ') + className}>
    <div className="flex min-w-0 items-center gap-2">
      <h3 className="min-w-0 flex-1 truncate text-base leading-tight font-bold">{zone.name}</h3>
      {compact && <span className="shrink-0 font-hud text-xs text-muted tabular-nums">{zone.online}/{zone.capacity} 人</span>}
      <button type="button" aria-label="关闭" onClick={close} disabled={busy}
        className="-m-1 grid size-9 shrink-0 cursor-pointer place-items-center rounded-[3px] text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-40">✕</button>
    </div>
    {!compact && <div className="flex items-center gap-2 text-xs text-muted">
      <span className="font-hud tabular-nums">{zone.online}/{zone.capacity} 人</span>
      <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-[1px] border border-edge/40 bg-raise-2">
        <span className={'block h-full ' + (state === 'full' ? 'bg-human' : 'bg-jade')} style={{ width: fill + '%' }} />
      </span>
      <span>余额 <b className={'tabular-nums ' + (short ? 'text-danger' : 'text-mp')}>{Math.floor(snapshot.mp)} MP</b></span>
    </div>}
    {zone.isOpen && !(compact && (error || reason)) && <ZoneNotes zone={zone.zoneId} name={zone.name} />}
    {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    <p role="status" className={'text-xs empty:hidden ' + (compact && error ? 'sr-only ' : '') + (blocked ? 'font-bold text-danger' : 'text-muted')}>
      {blocked ? <>无法进入：<b>{reason}</b>{short && wait > 0 && '，约 ' + wait + ' 秒后够用'}</> : reason}
    </p>
    <PixelButton data-testid="atlas-confirm" tone="primary" pending={busy} disabled={reason !== null}
      className="min-h-11 w-full text-sm" onClick={confirm}>
      {busy ? '正在进入…' : <>进入 <span className="font-hud text-xs tabular-nums opacity-90">−{rules.entryCost} MP</span></>}
    </PixelButton>
  </div>
}
