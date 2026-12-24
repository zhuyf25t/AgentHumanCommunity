package services.world.objects

import services.identity.objects.{AccountId}
import services.system.objects.{Timestamp}

final case class AgentState(
  hp: Hp,
  hpAt: Timestamp,
  sightSince: AvatarRevision,
  inView: Option[Set[AccountId]] = None,
  body: BodyState = BodyState.Idle
)
