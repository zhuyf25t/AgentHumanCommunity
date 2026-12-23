import { useEffect, useState } from 'react'
import type { Tile } from '@/apis/world/objects/Tile'
import { useMediaQuery } from '@/platform/browser/useMediaQuery'

const KEY = 'ahc-first-steps'

function walkedBefore(): boolean {
  try { return localStorage.getItem(KEY) !== null } catch { return true }
}

// 第一次进园时告诉人怎么迈步。走出第一步就收起，这台设备上不再出现。不拦点击。
// 最小的横屏放不下两条，有通知时先让通知说话；小手机竖屏容得下一条通知，两条才让。
export function FirstSteps({ tile }: { tile: Tile }) {
  const [start, setStart] = useState(() => walkedBefore() ? null : tile)
  const touch = useMediaQuery('(pointer: coarse)')
  const walked = !!start && (start.x !== tile.x || start.y !== tile.y)
  useEffect(() => {
    if (!walked) return
    try { localStorage.setItem(KEY, '1') } catch { /* 存不下就下次再提示一回。 */ }
    setStart(null)
  }, [walked])
  if (!start || walked) return null
  return <p role="status" data-testid="first-steps"
    className="pointer-events-none relative z-10 m-0 max-w-[calc(100%-24px)] rounded-[3px] border-2 border-edge bg-gold px-3 py-1 text-center text-[13px] leading-5 font-bold text-balance text-edge shadow-pixel [@media(max-height:480px)]:@max-[560px]:group-has-[[data-notices]>*]/world:hidden max-sm:[@media(min-height:481px)_and_(max-height:680px)]:group-has-[[data-notices]>:nth-child(2)]/world:hidden">
    {touch ? '点一下地面，就会走过去。遇见人，点 TA 看名片。' : '点一下地面就会走过去，也可以按 WASD。遇见人，点 TA 看名片。'}
  </p>
}
