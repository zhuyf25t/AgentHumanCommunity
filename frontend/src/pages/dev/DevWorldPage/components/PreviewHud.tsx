import { useEffect, useState, type RefObject } from 'react'
import type { AccountId } from '@/objects/identity/AccountId'
import type { MapMeta } from '@/objects/world/MapMeta'
import type { Facing } from '@/objects/world/Facing'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { ProgressBar } from '@/pages/WorldPage/components/control/ProgressBar'
import { sceneName } from '@/pages/functions/world/sceneName'
import { SpriteFace } from '@/pages/components/profile/SpriteFace'
import type { PreviewSample } from '../objects/PreviewSample'
import { previewRules } from '../functions/previewRules'
import type { PreviewInput } from '../hooks/usePreviewWalk'

function Cooldown({ until }: { until: number }) {
  const [left, setLeft] = useState(() => Math.ceil((until - Date.now()) / 1000))
  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = Math.ceil((until - Date.now()) / 1000)
      setLeft(remaining)
      if (remaining <= 0) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [until])
  if (left <= 0) return null
  return <p role="timer" data-testid="cooldown" className="mt-2 text-xs text-danger">
    社交冷却 · {Math.floor(left / 60)} 分 {String(left % 60).padStart(2, '0')} 秒
  </p>
}

export function PreviewHud({ sample, maps, map, choose, openCard, cooldown }: {
  sample: PreviewSample
  maps: readonly MapMeta[]
  map: MapMeta
  choose: (id: string) => void
  openCard: () => void
  cooldown: number | null
}) {
  const me = sample.cards.get(sample.self.accountId)
  if (!me) return null
  return <PixelPanel data-testid="player-card"
    className="absolute top-3 left-3 z-10 w-[268px] max-w-[calc(100%-24px)] p-2.5 sm:max-w-[calc(100%-234px)]">
    <button type="button" className="flex w-full cursor-pointer items-center gap-2.5 text-left"
      aria-label="查看我的名片" onClick={openCard}>
      <SpriteFace skinId={me.face.skinId} className="size-11 rounded-[3px] border-2 border-edge" />
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[15px] leading-5">{me.face.displayName}</b>
        <span className="block truncate text-xs text-muted">@{me.handle}</span>
        <span className="mt-0.5 inline-flex rounded-[3px] bg-human/15 px-1.5 text-[11px] leading-[18px] text-human">
          本地预览
        </span>
      </span>
      <PixelIcon name="card" className="size-4 text-muted" />
    </button>
    {cooldown !== null && <Cooldown until={cooldown} />}
    <p className="mt-2 text-[11px] text-muted">HP 不可攻击 · 人类操控</p>
    <div className="mt-1 flex items-center gap-2 font-hud text-[11px] text-muted">
      MP <ProgressBar label="MP" value={previewRules.mpMax} max={previewRules.mpMax} />
      <span>{previewRules.mpMax}/{previewRules.mpMax}</span>
    </div>
    {maps.length > 1 && <select className="mt-2 w-full rounded-control bg-raise p-1.5 text-xs"
      aria-label="预览场景" value={map.scene}
      onChange={event => { choose(event.target.value); event.target.blur() }}>
      {maps.map(item => <option key={item.scene} value={item.scene}>{sceneName(item.scene)}</option>)}
    </select>}
  </PixelPanel>
}

export type Selection =
  | { kind: 'cards'; ids: readonly AccountId[] }
  | { kind: 'point'; text: string }

export function PreviewCards({ sample, ids, close }: {
  sample: PreviewSample; ids: readonly AccountId[]; close: () => void
}) {
  return <Dialog title="玩家名片" onDismiss={close}>
    {ids.map(id => {
        const card = sample.cards.get(id)
        if (!card) return null
        const { face, handle } = card
        const controller = (sample.others.get(id) ?? sample.self).controller
        return <article key={id} className="mb-3 flex gap-3 rounded-panel bg-raise p-3">
          <SpriteFace skinId={face.skinId} label={face.displayName} className="size-14 rounded-control" />
          <div className="min-w-0">
            <h3 className="font-bold">{face.displayName} <span className="text-xs font-normal text-muted">@{handle}</span></h3>
            {controller.kind === 'Human' ? <span className="text-xs text-human">人类</span>
              : <span className="text-xs text-agent">Agent · HP {controller.hp}/{previewRules.hpMax}</span>}
            <p className="my-1 text-sm">{face.bio}</p>
            <p className="text-xs text-muted">{face.tags.map(tag => '#' + tag).join(' ')}</p>
          </div>
        </article>
      })}
    <PixelButton className="mt-3 w-full" onClick={close}>关闭</PixelButton>
  </Dialog>
}

export function PreviewControls({ input, nearby, openMap, canInspect }: {
  input: RefObject<PreviewInput | null>
  nearby: () => void
  openMap: () => void
  canInspect: boolean
}) {
  function arrow(direction: Facing, label: string, icon: string) {
    return <PixelButton aria-label={'向' + label + '走'} className="size-10 touch-none select-none"
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId)
        input.current?.press(String(event.pointerId), direction)
      }}
      onLostPointerCapture={event => input.current?.release(String(event.pointerId))}
      onClick={event => {
        if (event.detail !== 0) return
        input.current?.press('activate', direction)
        input.current?.release('activate')
      }}>{icon}</PixelButton>
  }
  return <>
    <PixelPanel className="absolute bottom-3 left-3 z-10 grid grid-cols-3 gap-1 p-1.5 md:hidden">
      <span />{arrow('N', '北', '↑')}<span />
      {arrow('W', '西', '←')}{arrow('S', '南', '↓')}{arrow('E', '东', '→')}
    </PixelPanel>
    <PixelPanel className="absolute right-3 bottom-3 z-10 flex items-center gap-1.5 p-1.5 md:right-auto md:left-3">
      <span className="hidden px-1.5 text-xs text-muted lg:block">WASD / 方向键移动</span>
      <PixelButton onClick={nearby} disabled={!canInspect}>附近</PixelButton>
      <PixelButton onClick={openMap}>地图 <span className="hidden font-hud text-muted md:inline">M</span></PixelButton>
    </PixelPanel>
  </>
}
