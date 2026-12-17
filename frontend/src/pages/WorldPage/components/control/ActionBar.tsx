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

const slot = 'min-h-[52px]! flex-col gap-0.5! px-2! py-1! text-xs! whitespace-nowrap max-sm:min-h-11! max-sm:min-w-10! max-sm:px-1!'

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
  const pickerReason = reason ?? (nearby.length === 0 ? '附近没有可以搭话的人' : null)
  const canLeave = leave !== null && control.canTravel && !switching

  useLayoutEffect(() => {
    if (!cooling) return
    const timer = window.setTimeout(() => wake(Date.now()), Math.max(1, deadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [cooling, deadline])

  useLayoutEffect(() => {
    if ((dialog === 'leave' && !canLeave) || (dialog === 'circle' && reason) ||
        (dialog === 'acquaint' && pickerReason)) show(null)
  }, [canLeave, reason, pickerReason, dialog])

  if (!signedIn) return null
  return <nav data-testid="action-bar" aria-label="世界动作"
    className="absolute bottom-3 left-1/2 z-10 grid w-max max-w-[98%] -translate-x-1/2 justify-items-center gap-1">
    {command.kind === 'failed' && <PixelPanel data-testid="delegation-error" role="alert" className="px-3 py-1 text-xs text-danger!">
      {delegationFailure(command.failure)}
    </PixelPanel>}
    {inside && <div className="flex items-center gap-2">
      {!control.canMove && control.avatar && <PixelButton className="md:hidden" onClick={openMap}>查看地图</PixelButton>}
      <PixelButton data-testid="preview-campus" onClick={previewCampus}>预览校园</PixelButton>
      <PixelButton data-testid="leave-world" onClick={() => show('leave')} disabled={!canLeave}
        title={canLeave ? '免费退出当前片区' : '需由本人接管，等待当前操作完成'}>返回总图</PixelButton>
    </div>}
    <PixelPanel className="flex flex-wrap items-stretch justify-center gap-1 p-1.5">
      <PixelButton data-testid="chat-toggle" className={slot + ' aria-expanded:border-mp-new/60! aria-expanded:bg-raise-2!'}
        aria-expanded={expanded} onClick={() => setChatExpanded(!expanded)}>
        <Slot icon="chat">聊天{unread > 0 && <span className="text-human">{unread > 99 ? '99+' : unread}</span>}</Slot>
      </PixelButton>
      {inside && <>
        <PixelButton data-testid="circle-draw" className={slot} disabled={!!reason} title={reason ?? '在原地画圈'}
          aria-haspopup="dialog" aria-expanded={dialog === 'circle'} onClick={() => show('circle')}>
          <Slot icon="circle">画圈</Slot>
        </PixelButton>
        <div className="relative flex">
          <PixelButton data-testid="acquaint-button" className={slot} disabled={!!pickerReason}
            title={pickerReason ?? '向附近的人搭话'} aria-haspopup="dialog" aria-expanded={dialog === 'acquaint'}
            onClick={() => show('acquaint')}>
            <Slot icon="wave">搭话<span className="rounded-full bg-human px-1 text-[10px] leading-4 font-bold text-ground">{nearby.length}</span></Slot>
          </PixelButton>
          {dialog === 'acquaint' && !pickerReason && <AcquaintPicker nearby={nearby} refresh={refresh} onClose={() => show(null)} />}
        </div>
        <PixelButton data-testid="open-map" className={slot} disabled={!control.canMove}
          title={control.canMove ? '打开地图选择落点' : '本人接管后可穿越，按 M 浏览地图'} onClick={openMap}>
          <Slot icon="map">穿越<kbd className="hidden rounded bg-ground px-1 font-hud text-[10px] text-muted sm:inline">M</kbd></Slot>
        </PixelButton>
      </>}
      <span className="w-px self-stretch bg-line" aria-hidden="true" />
      {agent && !temporarySeconds && <PixelButton data-testid="takeover" className={slot}
        disabled={!online || switching} title="自己走动，停手 20 秒后自动交还 Agent" onClick={takeBody}>
        <Slot icon="people">我来走</Slot>
      </PixelButton>}
      <PixelButton data-testid="delegation-toggle" className={slot + (agent ? ' border-agent/50! bg-agent/20!' : '')}
        disabled={!online || switching} onClick={toggle}>
        <Slot icon="agent">{temporarySeconds ? '交还 Agent · ' + temporarySeconds + 's' :
          agent ? '自己操控' : '委托 Agent'}</Slot>
      </PixelButton>
    </PixelPanel>
    {inside && <p className="hidden rounded-full bg-ground/80 px-2.5 text-[11px] leading-5 text-muted sm:block">
      {control.role === 'Monitor' ? 'Agent 托管中 · 仍可搭话、画圈和聊天 · M 大地图' :
        'WASD 移动 · 点地寻路 · 点人看名片 · M 大地图 · Esc 关闭或停步'}
    </p>}
    {dialog === 'circle' && !reason && <CircleDrawDialog refresh={refresh} onClose={() => show(null)} />}
    {dialog === 'leave' && leave && canLeave && <Dialog title="返回校园总图？" onDismiss={() => show(null)}>
      <p className="text-sm">本次退出免费，当前位置的席位会释放。再进入片区{fee ? '将消耗 ' + fee + ' MP' : '将按入区规则扣费'}。</p>
      <div className="mt-4 flex justify-end gap-2">
        <PixelButton onClick={() => show(null)}>取消</PixelButton>
        <PixelButton data-testid="confirm-leave" onClick={() => { show(null); leave() }}>确认返回</PixelButton>
      </div>
    </Dialog>}
  </nav>
}
