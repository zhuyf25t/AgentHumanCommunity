package services.world.objects


final case class WalkProgress(
  revision: AvatarRevision,
  self: SelfStatus,
  resolvedThrough: Option[WalkSeq]
)
