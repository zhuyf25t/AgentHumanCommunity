package services.world.objects

import services.system.objects.{Timestamp}

enum ZoneStatus:
  case Open
  case Closing(since: Timestamp)
  case Closed(since: Timestamp)

  def isOpen: Boolean = this match
    case Open => true
    case Closing(_) | Closed(_) => false
