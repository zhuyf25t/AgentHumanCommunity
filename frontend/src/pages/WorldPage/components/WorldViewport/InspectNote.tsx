import { useEffect } from 'react'
import { PixelButton } from '@/components/ui/PixelButton'
import { pixelPanelClass } from '@/components/ui/PixelPanel'
import { inscriptionLines } from '../../functions/map/inscriptionLines'

type Props = {
  place: string
  /** 这个场景里看过几处、一共几处。 */
  seen: { read: number; total: number } | null
  text: string
  onWalk: (() => void) | null
  onClose: () => void
}

// 查看点的一小段文字。按句分行，宋体，留出行距；矮屏改成左右排，仍在操作栏上方。
export function InspectNote({ place, seen, text, onWalk, onClose }: Props) {
  useEffect(() => {
    // 先于走路的按键处理：Esc 这一下只合上卡片，不顺带停步。
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open]')) return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    document.addEventListener('keydown', dismiss, true)
    return () => document.removeEventListener('keydown', dismiss, true)
  }, [onClose])
  return <aside role="dialog" aria-label="查看场景细节"
    className={pixelPanelClass + ' hud-scale relative z-[15] flex min-h-0 w-[calc(100%-24px)] max-w-[360px] flex-col gap-3 bg-panel-solid! px-5 pt-4 pb-3 motion-safe:animate-[note-in_160ms_ease-out] ' +
      '[@media(max-height:640px)]:max-w-lg [@media(max-height:640px)]:flex-row [@media(max-height:640px)]:items-end [@media(max-height:640px)]:px-3 [@media(max-height:640px)]:py-2'}>
    <p className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto font-prose text-[16px] leading-[1.8] break-words [@media(max-height:640px)]:text-[14px] [@media(max-height:640px)]:leading-[1.55]">
      {inscriptionLines(text).map((line, i) => <span key={i} className="block [@media(max-height:640px)]:inline">{line}</span>)}
    </p>
    <div className="flex shrink-0 items-center gap-2 [@media(max-height:480px)]:gap-1.5">
      <span className="mr-auto grid min-w-0 text-xs leading-4 text-muted [@media(max-height:640px)]:hidden">
        <span className="truncate">{place}</span>
        {seen && seen.total > 1 && <span data-testid="inspect-seen" className="truncate text-[11px]">
          {seen.read < seen.total ? '看过 ' + seen.read + ' / ' + seen.total + ' 处' : '这里的 ' + seen.total + ' 处都看过了'}</span>}
      </span>
      {onWalk && <PixelButton onClick={onWalk}>走到这里</PixelButton>}
      <PixelButton onClick={onClose}>关闭</PixelButton>
    </div>
  </aside>
}
