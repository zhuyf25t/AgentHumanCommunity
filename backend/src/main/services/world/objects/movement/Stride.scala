package services.world.objects

import services.system.objects.{Timestamp}

final case class Stride(
  from: Tile,
  to: Tile,
  arriveAt: Timestamp,
  claim: LandingClaim,
  seq: Option[WalkSeq]
)
