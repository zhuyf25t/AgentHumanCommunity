package services.community.objects

import services.identity.objects.{AccountId}

final case class GlobalWindow(
  lines: Vector[GlobalLine],
  lastSentAt: Map[AccountId, Long]
)
