package services.world.objects


final case class MovementState(
  stride: Option[Stride] = None,
  next: MovementPlan = MovementPlan.Idle,
  resolvedThrough: Option[WalkSeq] = None
)
