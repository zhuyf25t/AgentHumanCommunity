package services.world.objects

import services.identity.objects.{AccountId, Handle}
import services.social.objects.{CircleId}
import services.system.objects.{Timestamp}

enum BodyState:
  case Idle
  case Wander(progress: Roaming = Roaming.Choosing())
  case SeekCrowd(progress: Roaming = Roaming.Choosing())
  case Follow(account: AccountId, handle: Handle,
              missingSince: Option[Timestamp] = None)
  case Stay(circle: CircleId)
  case GoTo(target: Tile)

  def mode: BodyMode = this match
    case Idle                 => BodyMode.Idle
    case Wander(_)            => BodyMode.Wander
    case SeekCrowd(_)         => BodyMode.SeekCrowd
    case Follow(_, handle, _) => BodyMode.Follow(handle)
    case Stay(circle)         => BodyMode.Stay(circle)
    case GoTo(target)         => BodyMode.GoTo(target)
