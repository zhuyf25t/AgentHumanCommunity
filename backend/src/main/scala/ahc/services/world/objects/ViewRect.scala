package ahc.services.world.objects

object ViewRect: // [FROZEN]
  /** 与 RosterView.visible 同一口径：|dx| ≤ viewHalfWidth 且 |dy| ≤ viewHalfHeight。 */
  def contains(viewer: Pos, target: Pos, rules: GameRules): Boolean =
    math.abs(target.x - viewer.x) <= rules.viewHalfWidth &&
      math.abs(target.y - viewer.y) <= rules.viewHalfHeight
