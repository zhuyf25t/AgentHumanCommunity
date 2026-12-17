package services.world.utils

import services.identity.objects.AccountId
import services.world.objects.*

private[world] object AvatarProjection:
  private[world] def publicView(id: AccountId, settled: OnlineAvatar): AvatarView =
    val controller = settled.agent.fold[Controller](Controller.Human)(a => Controller.Agent(a.hp))
    AvatarView(id, settled.state.location, settled.state.facing, controller)

  private[world] def self(id: AccountId, settled: OnlineAvatar): SelfStatus =
    val s = settled.state
    val route = s.movement.next match
      case MovementPlan.RouteTo(target, path) =>
        Some(Route(target, path.length + s.movement.stride.size))
      case _ => None
    SelfStatus(publicView(id, settled), s.mp, s.socialCooldownUntil, route)

  private[world] def record(avatar: OnlineAvatar, previous: AvatarRecord): AvatarRecord =
    previous.copy(
      mp = avatar.state.mp,
      mpAt = avatar.state.mpAt,
      hp = avatar.agent.fold(previous.hp)(_.hp),
      hpAt = avatar.agent.fold(previous.hpAt)(_.hpAt),
      socialCooldownUntil = avatar.state.socialCooldownUntil
    )
