package services.world.objects

import services.system.objects.{Timestamp}

final case class MovementAdvance(
  state: AvatarState,
  landedAt: Option[Timestamp],
  landed: Vector[Tile]
)
