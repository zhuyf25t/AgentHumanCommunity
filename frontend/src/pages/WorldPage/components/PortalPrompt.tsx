import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'
import { useLiveWorldSelect } from '@/features/world/stores/liveWorldStore'
import type { usePortal } from '../hooks/travel/usePortal'
import { travelBusy } from '../hooks/travel/useTravel'

export function PortalPrompt({ portal, canUse }: {
  portal: ReturnType<typeof usePortal>
  canUse: boolean
}) {
  const tile = useLiveWorldSelect(live => live.self?.avatar.tile)
  if (!tile || (!portal.choices.length && !portal.notice)) return null
  return <PixelPanel data-testid="portal-prompt"
    className="absolute bottom-32 left-1/2 z-10 grid w-max max-w-[94%] -translate-x-1/2 gap-1.5 p-2 text-center text-xs">
    <div className="flex flex-wrap justify-center gap-1.5">
      {portal.choices.map(({ entrance, destination }) => {
        const direction = entrance.y < tile.y ? '北' : entrance.y > tile.y ? '南' : entrance.x < tile.x ? '西' : '东'
        return <PixelButton key={entrance.x + ',' + entrance.y}
          disabled={!canUse || travelBusy(portal.state)} onClick={() => portal.confirm(entrance)}>
          通过此门 · {direction} → {destination}
        </PixelButton>
      })}
    </div>
    {portal.notice && <span role="status" className="text-human">{portal.notice}</span>}
  </PixelPanel>
}
