import type { GameRules } from '@/apis/world/objects/GameRules'
import { PixelButton } from '@/components/ui/PixelButton'
import { PixelPanel } from '@/components/ui/PixelPanel'

export function KnockoutNotice({ rules, onClose }: { rules: GameRules | null; onClose: () => void }) {
  const minutes = rules ? Math.ceil(rules.knockoutCooldownSec / 60) : 0
  return <PixelPanel role="status" data-testid="knockout-notice" className="grid gap-2 bg-panel-solid px-3 py-2.5 text-[13px] leading-5">
    <p className="m-0">
      <b>你的角色被人驱赶，回到了总图。</b><br />
      {minutes > 0 ? minutes + ' 分钟内不能搭话和聊天' : '暂时不能搭话和聊天'}，仍可以进园走走。由你自己操控时，不会被驱赶。
    </p>
    <PixelButton data-testid="knockout-close" className="justify-self-end pointer-coarse:min-h-10" onClick={onClose}>知道了</PixelButton>
  </PixelPanel>
}
