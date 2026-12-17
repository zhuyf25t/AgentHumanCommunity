import type { PlayerCard } from '../../../../../apis/profile/objects/PlayerCard'
import type { AvatarView } from '../../../../../apis/world/objects/avatars/AvatarView'
import type { Hp } from '../../../../../apis/world/objects/avatars/Hp'
import type { AvatarLook } from '../objects/AvatarLook'

export function avatarLook(
  avatar: AvatarView, card: PlayerCard | null, mine: boolean, blocked: boolean, hpMax: Hp
): AvatarLook {
  const { accountId, tile, facing, controller } = avatar
  const face = card?.accountId === accountId ? card.face : null
  return {
    accountId, tile, facing, controller,
    name: mine ? '我' : face?.displayName ?? '某位同学',
    skinId: face?.skinId ?? null,
    hpRatio: controller.kind === 'Human' ? null :
      hpMax > 0 ? Math.min(1, Math.max(0, controller.hp / hpMax)) : 0,
    faded: blocked
  }
}
