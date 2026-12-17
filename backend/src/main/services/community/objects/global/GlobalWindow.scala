package services.community.objects

import services.identity.objects.{AccountId}

final case class GlobalWindow(
  epoch: GlobalEpoch,
  next: Long,
  lines: Vector[GlobalLine],
  lastSentAt: Map[AccountId, Long]
)
