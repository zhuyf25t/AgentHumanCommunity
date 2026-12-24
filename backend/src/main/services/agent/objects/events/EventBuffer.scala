package services.agent.objects

import services.identity.objects.{Handle}
import services.system.objects.{Timestamp}
import services.world.objects.{AvatarRevision}

private[agent] final case class EventBuffer(
  cursor: Long = 0L,
  recent: Vector[EventEnvelope] = Vector.empty,
  sightSince: Option[AvatarRevision] = None,
  visible: Set[Handle] = Set.empty,
  lastSight: Map[Handle, Timestamp] = Map.empty
)
