package services.world.objects

import services.system.objects.{Timestamp}

final case class AvatarState(
  scene: SceneId,
  position: OccupantPosition,
  facing: Facing,
  mp: Mp,
  mpAt: Timestamp,
  movement: MovementState = MovementState(),
  socialCooldownUntil: Option[Timestamp] = None
):
  def location: Location = Location(scene, position.currentTile)
