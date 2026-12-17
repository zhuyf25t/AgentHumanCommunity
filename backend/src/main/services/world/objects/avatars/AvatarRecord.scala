package services.world.objects

import services.identity.objects.{ActorKind}
import services.system.objects.{Timestamp}

final case class AvatarRecord(
  mp: Mp,
  mpAt: Timestamp,
  hp: Hp,
  hpAt: Timestamp,
  delegation: ActorKind,
  socialCooldownUntil: Option[Timestamp]
)
