package services.system.utils

import services.world.objects.ZoneId

/** The complete allow-list for the running process. No command accepts a path. */
private[system] enum LocalCommand:
  case CloseZoneByAdmin(zone: ZoneId)
  case OpenZoneByAdmin(zone: ZoneId)
  case ReloadArtByAdmin

private[system] object LocalCommand:
  private[system] def parse(args: List[String]): Either[String, LocalCommand] =
    args match
      case List("zone", "close", raw) => ZoneId.parse(raw).map(CloseZoneByAdmin(_))
      case List("zone", "open", raw) => ZoneId.parse(raw).map(OpenZoneByAdmin(_))
      case List("assets", "reload") => Right(ReloadArtByAdmin)
      case _ => Left("Unknown maintenance command")

  private[system] def write(cmd: LocalCommand): String = cmd match
    case CloseZoneByAdmin(zone) => s"zone close $zone"
    case OpenZoneByAdmin(zone) => s"zone open $zone"
    case ReloadArtByAdmin => "assets reload"
