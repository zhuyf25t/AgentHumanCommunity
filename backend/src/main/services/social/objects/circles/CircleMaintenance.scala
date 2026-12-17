package services.social.objects

import services.system.objects.{Timestamp}
import services.world.objects.{ZoneId}

enum CircleMaintenance:
  case Pause(since: Timestamp)
  case Reconcile(originalZone: ZoneId)
  case Resume(at: Timestamp)
