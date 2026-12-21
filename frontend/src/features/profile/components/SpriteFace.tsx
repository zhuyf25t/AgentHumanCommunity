import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import type { SkinId } from '../../../apis/profile/objects/skins/SkinId'
import { readSpriteAtlas, skinName, spriteFrame, subscribeSpriteAtlas } from '../../../platform/art/spriteAtlas'

export function SpriteFace({ skinId, className = 'h-9 w-9 rounded-control', label }: {
  skinId: SkinId
  className?: string
  label?: string
}): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const atlas = useSyncExternalStore(subscribeSpriteAtlas, readSpriteAtlas)
  useLayoutEffect(() => {
    if (!atlas) return
    const ctx = canvas.current?.getContext('2d')
    if (!ctx) return
    const { x, y, width, height } = spriteFrame(atlas, skinId, 'S', 0)
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, 16, 16)
    ctx.drawImage(atlas.image, x, y, width, height, 0, 0, 16, 16)
  }, [atlas, skinId])
  const name = label ?? (atlas ? skinName(atlas, skinId) : skinId)
  return atlas ? (
    <canvas ref={canvas} width={16} height={16} role="img" aria-label={name} data-sprite={skinId}
      className={'shrink-0 bg-raise [image-rendering:pixelated] ' + className} />
  ) : (
    <span role="img" aria-label={name} data-sprite={skinId}
      className={'grid shrink-0 place-items-center overflow-hidden bg-raise text-[10px] text-muted ' + className}>
      {name}
    </span>
  )
}
