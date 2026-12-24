package services.world.objects

/** plan 决定如何继续走。resolvedThrough 是已经处理完的最后一条按键序号。 */
final case class MovementState(
  plan: MovementPlan = MovementPlan.Idle,
  resolvedThrough: Option[WalkSeq] = None
):
  def stride: Option[Stride] = plan match
    case MovementPlan.Idle | MovementPlan.AwaitInput(_) => None
    case MovementPlan.Manual(step, _)                   => Some(step)
    case MovementPlan.RouteTo(step, _, _)               => Some(step)
