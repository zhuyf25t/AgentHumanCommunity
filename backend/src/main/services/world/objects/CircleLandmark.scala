package services.world.objects


enum CircleLandmark:
  case Seekable(center: Location)
  case AnchorOnly(center: Location)
