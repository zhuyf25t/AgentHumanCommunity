package services.world.objects

/** Social 决定圈的阶段和成员。World 只需要圈心，以及寻人时能否主动靠近它。 */
enum CircleLandmark:
  case AnchorOnly(center: Location) // 接纳期，仅供已指定的驻圈动作定位
  case Seekable(center: Location)   // 固定后也能成为寻人目标

  def location: Location = this match
    case AnchorOnly(center) => center
    case Seekable(center) => center
