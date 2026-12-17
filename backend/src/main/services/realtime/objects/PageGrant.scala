package services.realtime.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, HCursor, JsonObject}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Schema}

enum PageGrant:
  case Pilot(lease: PilotLeaseId)
  case Monitor, Occupied

object PageGrant:
  private[realtime] def fields(grant: PageGrant): JsonObject =
    grant match
      case Pilot(id) => JsonObject(
        "role" -> (TabRole.Pilot: TabRole).asJson,
        "lease" -> id.asJson
      )
      case Monitor  => JsonObject("role" -> (TabRole.Monitor: TabRole).asJson)
      case Occupied => JsonObject("role" -> (TabRole.Occupied: TabRole).asJson)

  private[realtime] def read(c: HCursor): Decoder.Result[PageGrant] =
    c.get[TabRole]("role").flatMap {
      case TabRole.Pilot => c.get[PilotLeaseId]("lease").map(Pilot.apply)
      case role @ (TabRole.Monitor | TabRole.Occupied) =>
        if c.downField("lease").succeeded then
          Left(DecodingFailure("Unexpected lease", c.history))
        else Right(if role == TabRole.Monitor then Monitor else Occupied)
    }

  private[realtime] given Schema[PageGrant] = Schema.derived[PageGrant]
