package services.world.objects

import services.identity.objects.{AccountId}
import services.social.objects.{CircleId}

final case class BodyScene(
  people: Map[AccountId, Tile],
  circles: Map[CircleId, CircleLandmark],
  occupied: Set[Tile]
)
