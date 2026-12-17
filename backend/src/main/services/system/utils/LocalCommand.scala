package services.system.utils

import services.identity.objects.Handle
import services.profile.objects.SkinId
import services.world.objects.ZoneId

/** The complete allow-list for the running process. No command accepts a path. */
private[system] enum LocalCommand:
  case Close(zone: ZoneId)
  case Open(zone: ZoneId)
  case Reload
  case Grant(handle: Handle, id: SkinId)
  case Revoke(handle: Handle, id: SkinId)

private[system] object LocalCommand:
  private[system] def parse(args: List[String]): Either[String, LocalCommand] =
    args match
      case List("zone", "close", raw) => ZoneId.parse(raw).map(Close(_))
      case List("zone", "open", raw) => ZoneId.parse(raw).map(Open(_))
      case List("assets", "reload") => Right(Reload)
      case List("skin", verb, name, raw) =>
        for
          handle <- Handle.parse(name)
          skin <- SkinId.parse(raw)
          cmd <- verb match
            case "grant" => Right(Grant(handle, skin))
            case "revoke" => Right(Revoke(handle, skin))
            case _ => Left("Unknown skin command")
        yield cmd
      case _ => Left("Unknown maintenance command")

  private[system] def write(cmd: LocalCommand): String = cmd match
    case Close(zone) => s"zone close $zone"
    case Open(zone) => s"zone open $zone"
    case Reload => "assets reload"
    case Grant(handle, skin) => s"skin grant $handle $skin"
    case Revoke(handle, skin) => s"skin revoke $handle $skin"
