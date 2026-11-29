package ahc.services.realtime.objects

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.world.objects.{AvatarView, GameRules, Pos}

object RosterView: // [FROZEN]
  def visible(viewer: Pos, others: List[AvatarView], rules: GameRules): List[AvatarView] =
    others.filter { avatar =>
      math.abs(avatar.pos.x - viewer.x) <= rules.viewHalfWidth &&
        math.abs(avatar.pos.y - viewer.y) <= rules.viewHalfHeight
    }

  def gone(previous: Set[AccountId], current: List[AvatarView]): List[AccountId] =
    (previous -- current.iterator.map(_.accountId)).toList
