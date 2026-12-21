import type { SkinId } from '../../../apis/profile/objects/skins/SkinId'
import { SpriteFace } from './SpriteFace'

const sizes = { sm: 'size-14 p-1', md: 'size-20 p-1.5', lg: 'size-28 p-2' }

/** 名片头像：像一块草坪地砖，角色站在上面，和世界里的比例与描边一致。 */
export function AvatarTile({ skinId, size = 'md', label, tone = 'human' }: {
  skinId: SkinId
  size?: keyof typeof sizes
  label?: string
  tone?: 'human' | 'agent'
}): React.JSX.Element {
  return <span className={'grid shrink-0 place-items-center rounded-[4px] border-2 shadow-[3px_3px_0_rgb(29_47_47/0.22)] '
    + 'bg-[linear-gradient(#efe9d6_0_62%,#c9d7a4_62%_100%)] ' + (tone === 'agent' ? 'border-agent ' : 'border-edge ') + sizes[size]}>
    <SpriteFace skinId={skinId} className="size-full bg-transparent!" {...(label ? { label } : {})} />
  </span>
}
