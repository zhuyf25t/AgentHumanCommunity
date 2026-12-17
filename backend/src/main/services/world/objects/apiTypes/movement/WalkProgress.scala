package services.world.objects


final case class WalkProgress(
  revision: WorldRevision,
  self: SelfStatus,
  resolvedThrough: Option[WalkSeq]
)
