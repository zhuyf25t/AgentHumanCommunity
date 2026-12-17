package services.agent.objects

import services.system.objects.{Timestamp}

private[agent] final case class PendingLines(
  place: ChatPlace,
  first: Timestamp,
  count: Int,
  lines: Vector[Line]
)
