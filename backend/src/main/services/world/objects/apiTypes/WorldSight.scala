package services.world.objects

import services.system.objects.{Timestamp}

final case class WorldSight(
  revision: AvatarRevision,
  self: SelfStatus,
  mode: BodyMode,
  visible: Set[Tile],
  nearby: List[AvatarView],
  portals: List[PortalBrief],
  at: Timestamp
)
