import { useLayoutEffect, useState } from 'react'
import { Dialog } from '@/components/ui/Dialog'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelIcon } from '@/components/ui/PixelIcon'
import { useWorldInfo } from '@/features/world/stores/worldStore'

const place = 'flex min-h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[3px] text-[11px] whitespace-nowrap text-muted hover:bg-raise hover:text-text focus-visible:outline-2 focus-visible:outline-gold '
  + 'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted @max-[540px]:min-h-10 @max-[540px]:gap-1 [@media(max-height:480px)]:min-h-10 [@media(max-height:480px)]:gap-1'

// 去哪儿的两件事：看看整座校园，或者离开这一片。与地图放在一起，不占操作栏。
export function PlaceActions({ previewCampus, leave }: { previewCampus: () => void; leave: (() => void) | null }) {
  const [asking, ask] = useState(false)
  const fee = useWorldInfo()?.rules.entryCost
  const canLeave = leave !== null
  useLayoutEffect(() => { if (!canLeave) ask(false) }, [canLeave])
  return <>
    <div className="mt-1 flex border-t-2 border-dotted border-line pt-1 @max-[540px]:flex-col [@media(max-height:480px)]:flex-col">
      <button type="button" data-testid="preview-campus" className={place} onClick={previewCampus} title="打开校园总图看看，不会离开这里">
        <PixelIcon name="world" className="size-3" />看总图</button>
      <button type="button" data-testid="leave-world" className={place} onClick={() => ask(true)} disabled={!canLeave}
        title={canLeave ? '免费退出当前片区，去别处走走' : '需由本人接管，等待当前操作完成'}>
        <PixelIcon name="back" className="size-3" />返回总图</button>
    </div>
    {asking && leave && <Dialog title="离开这里，回到校园总图？" onDismiss={() => ask(false)}>
      <p className="text-sm leading-6">离开不花 MP，你现在站的位置会让出来。再进入任何一个片区{fee ? '要花 ' + fee + ' MP' : '将按入区规则扣费'}。</p>
      <div className="mt-4 flex justify-end gap-2">
        <PixelButton onClick={() => ask(false)}>再待一会儿</PixelButton>
        <PixelButton tone="primary" data-testid="confirm-leave" onClick={() => { ask(false); leave() }}>回到总图</PixelButton>
      </div>
    </Dialog>}
  </>
}
