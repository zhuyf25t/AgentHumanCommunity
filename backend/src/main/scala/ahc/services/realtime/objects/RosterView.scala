package ahc.services.realtime.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarView, Tile}

object RosterView: // [FROZEN]
  def visible(tiles: Set[Tile], others: List[AvatarView]): List[AvatarView] =
    others.filter(avatar => tiles(avatar.tile))

  def gone(previous: Set[AccountId], current: List[AvatarView]): List[AccountId] =
    (previous -- current.iterator.map(_.accountId)).toList
