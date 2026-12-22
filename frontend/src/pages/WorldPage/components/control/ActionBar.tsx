import { useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { setChatExpanded, useChat } from '@/features/chat/chatStore'
import { useSocial } from '@/features/social/socialStore'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import { useWorldInfo } from '@/features/world/stores/worldStore'
import type { useDelegation } from '../../hooks/control/useDelegation'
import { delegationFailure } from '../../functions/control/worldControl'
import type { Nearby } from '../../objects/Nearby'
import type { WorldControl } from '../../objects/WorldControl'
import { AcquaintPicker } from '../social/AcquaintPicker'
import { CircleDrawDialog } from '../social/CircleDrawDialog'

// 快捷栏的格子与角色同尺度：16px 图标、两字标签，手机上保持 44px 触控高度。
const slot = 'min-h-[50px] min-w-[54px] flex-col gap-0.5 px-2 py-1 text-xs whitespace-nowrap max-sm:min-h-11 max-sm:min-w-11 max-sm:px-1.5 max-sm:text-[11px]'
const badge = 'rounded-[2px] px-1 font-hud text-[10px] leading-4 font-bold tabular-nums'

function Slot({ icon, children }: { icon: ComponentProps<typeof PixelIcon>['name']; children: ReactNode }) {
  return <>
    <PixelIcon name={icon} className="size-4" />
    <span className="flex items-center gap-1">{children}</span>
  </>
}

export function ActionBar({ signedIn, control, nearby, delegation, refresh, openMap, previewCampus, leave }: {
  signedIn: boolean
  control: WorldControl
  nearby: readonly Nearby[]
  delegation: ReturnType<typeof useDelegation>
  refresh: () => void
  openMap: () => void
  previewCampus: () => void
  leave: (() => void) | null
}) {
  const { expanded } = useChat()
  const { inbox } = useSocial()
  const unread = inbox.reduce((count, row) => count + row.unread, 0)
  const [dialog, show] = useState<'acquaint' | 'circle' | 'leave' | null>(null)
  const gate = useLiveWorldSelect(live => live.gate)
  const until = useLiveWorldSelect(live => live.self?.socialCooldownUntil)
  const fee = useWorldInfo()?.rules.entryCost
  const [, wake] = useState(0)
  const deadline = until ? Date.parse(until) : 0
  const cooling = deadline > Date.now()
  const inside = !!gate?.presence.scene
  const online = signedIn && (control.role === 'Pilot' || control.role === 'Monitor')
  const agent = control.delegation === 'Agent'
  const { command, temporarySeconds, toggle, takeBody } = delegation
  const switching = command.kind === 'submitting'
  const reason = !online ? '尚未连接' : !control.avatar ? '等待角色进入场景' :
    agent && !temporarySeconds && gate?.blockers.includes('AgentOffline') ? 'Agent 离线，等待恢复或先接管' :
    cooling ? '社交冷却中，仍可在校园内走动' : null
  // 短暂断线或位置换版本时，留住正在填的画圈窗口，恢复后接着填。
  const interrupted = !online || !control.avatar
  const pickerReason = reason ?? (nearby.length === 0 ? '附近没有可以搭话的人' : null)
  const canLeave = leave !== null && control.canTravel && !switching

  useLayoutEffect(() => {
    if (!cooling) return
    const timer = window.setTimeout(() => wake(Date.now()), Math.max(1, deadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [cooling, deadline])

  useLayoutEffect(() => {
    if ((dialog === 'leave' && !canLeave) || (dialog === 'circle' && reason && !interrupted) ||
        (dialog === 'acquaint' && pickerReason)) show(null)
  }, [canLeave, reason, interrupted, pickerReason, dialog])

  if (!signedIn) return null
  return <nav data-testid="action-bar" aria-label="世界动作"
    className="relative z-10 mb-3 grid w-max max-w-[calc(100%-16px)] shrink-0 justify-items-center gap-1.5 pb-[env(safe-area-inset-bottom)]
      [@media(max-height:480px)]:flex flex-wrap items-center justify-center">
    {command.kind === 'failed' && <PixelPanel data-testid="delegation-error" role="alert" className="px-3 py-1 text-xs text-danger!">
      {delegationFailure(command.failure)}
    </PixelPanel>}
    {/* 搭话面板从快捷栏上方弹出，占用这一行的位置；面板是模态的，此时这一行本就点不到。 */}
    {inside && dialog !== 'acquaint' && <PixelPanel className="flex items-center gap-0.5 p-0.5 text-xs">
      <PixelButton tone="quiet" data-testid="preview-campus" onClick={previewCampus}>
        <PixelIcon name="world" className="size-3" />预览校园</PixelButton>
      <PixelButton tone="quiet" data-testid="leave-world" onClick={() => show('leave')} disabled={!canLeave}
        title={canLeave ? '免费退出当前片区' : '需由本人接管，等待当前操作完成'}>
        <PixelIcon name="back" className="size-3" />返回总图</PixelButton>
    </PixelPanel>}
    <PixelPanel className="flex flex-wrap items-stretch justify-center gap-1.5 p-1.5 max-sm:gap-1 max-sm:p-1">
      <PixelButton data-testid="chat-toggle" className={slot + ' aria-expanded:bg-gold/50'}
        aria-expanded={expanded} onClick={() => setChatExpanded(!expanded)}>
        <Slot icon="chat">聊天{unread > 0 && <span className={badge + ' bg-human text-on-human'}>{unread > 99 ? '99+' : unread}</span>}</Slot>
      </PixelButton>
      {inside && <>
        <div className="relative flex">
          <PixelButton data-testid="acquaint-button" className={slot} disabled={!!pickerReason}
            title={pickerReason ?? '向附近的人搭话'} aria-haspopup="dialog" aria-expanded={dialog === 'acquaint'}
            onClick={() => show('acquaint')}>
            <Slot icon="wave">搭话<span className={badge + ' ' + (nearby.length ? 'bg-jade text-on-human' : 'bg-edge/15 text-muted')}>{nearby.length}</span></Slot>
          </PixelButton>
          {dialog === 'acquaint' && !pickerReason && <AcquaintPicker nearby={nearby} refresh={refresh} onClose={() => show(null)} />}
        </div>
        <PixelButton data-testid="circle-draw" className={slot} disabled={!!reason} title={reason ?? '在原地画圈'}
          aria-haspopup="dialog" aria-expanded={dialog === 'circle'} onClick={() => show('circle')}>
          <Slot icon="circle">画圈</Slot>
        </PixelButton>
        <PixelButton data-testid="open-map" className={slot} disabled={!control.canMove}
          title={control.canMove ? '打开地图选择落点' : '本人接管后可穿越，按 M 浏览地图'} onClick={openMap}>
          <Slot icon="map">穿越<kbd className="hidden rounded-[2px] border border-edge/40 px-1 font-hud text-[10px] text-muted sm:inline">M</kbd></Slot>
        </PixelButton>
      </>}
      <span className="mx-0.5 w-0.5 self-stretch bg-edge/20" aria-hidden="true" />
      {agent && !temporarySeconds && <PixelButton data-testid="takeover" className={slot}
        disabled={!online || switching} title="自己走动，停手 20 秒后自动交还 Agent" onClick={takeBody}>
        <Slot icon="people">我来走</Slot>
      </PixelButton>}
      <PixelButton data-testid="delegation-toggle" className={slot + (agent ? ' bg-agent/15 text-agent' : '')}
        disabled={!online || switching} onClick={toggle}>
        <Slot icon="agent"><span className="tabular-nums">{temporarySeconds ? '交还 Agent · ' + temporarySeconds + 's' :
          agent ? '自己操控' : '委托 Agent'}</span></Slot>
      </PixelButton>
    </PixelPanel>
    {/* 操作提示是次要信息：世界区域窄或矮时让位给左下角的连接状态。 */}
    {inside && <p className="hidden rounded-[3px] bg-panel/85 px-2 text-[11px] leading-5 text-muted sm:block @max-[800px]:hidden! [@media(max-height:480px)]:hidden!">
      {control.role === 'Monitor' ? 'Agent 托管中 · 仍可搭话、画圈和聊天 · M 大地图' :
        'WASD 移动 · 点地寻路 · 点人看名片 · M 大地图 · Esc 关闭或停步'}
    </p>}
    {dialog === 'circle' && (!reason || interrupted) && <CircleDrawDialog paused={interrupted} refresh={refresh} onClose={() => show(null)} />}
    {dialog === 'leave' && leave && canLeave && <Dialog title="返回校园总图？" onDismiss={() => show(null)}>
      <p className="text-sm">本次退出免费，当前位置的席位会释放。再进入片区{fee ? '将消耗 ' + fee + ' MP' : '将按入区规则扣费'}。</p>
      <div className="mt-4 flex justify-end gap-2">
        <PixelButton onClick={() => show(null)}>取消</PixelButton>
        <PixelButton tone="primary" data-testid="confirm-leave" onClick={() => { show(null); leave() }}>确认返回</PixelButton>
      </div>
    </Dialog>}
  </nav>
}
