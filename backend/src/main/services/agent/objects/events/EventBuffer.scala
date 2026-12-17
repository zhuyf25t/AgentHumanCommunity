package services.agent.objects

import services.chat.objects.{ConversationId}
import services.identity.objects.{Handle}
import services.system.objects.{Timestamp}
import services.world.objects.{WorldRevision}

private[agent] final case class EventBuffer(
  cursor: Long = 0L,
  recent: Vector[EventEnvelope] = Vector.empty,
  batches: Map[ConversationId, PendingLines] = Map.empty,
  sightSince: Option[WorldRevision] = None,
  visible: Set[Handle] = Set.empty,
  lastSight: Map[Handle, Timestamp] = Map.empty
)
