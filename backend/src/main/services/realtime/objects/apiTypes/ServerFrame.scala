package services.realtime.objects

import io.circe.syntax.*
import io.circe.{Decoder, DecodingFailure, Encoder, HCursor, Json, JsonObject}
import services.system.objects.JsonConventions.given
import services.world.objects.{AgentGate, AvatarView, SelfStatus, WalkSeq, WorldInfo, AvatarRevision}
import sttp.tapir.{Schema}

enum ServerFrame:
  case Welcome(grant: PageGrant, info: WorldInfo, gate: AgentGate)
  case Roster(revision: AvatarRevision, avatars: List[AvatarView])
  case Status(revision: AvatarRevision, self: SelfStatus, resolvedThrough: Option[WalkSeq])
  case GateChanged(gate: AgentGate)
  case RoleChanged(grant: PageGrant)
  case CampusChanged
  case Relay(event: Event)

object ServerFrame:
  private def validRoster(avatars: List[AvatarView]): Boolean =
    avatars.distinctBy(_.accountId).size == avatars.size &&
      avatars.headOption.forall(first =>
        avatars.forall(_.location.scene == first.location.scene))

  given Encoder[ServerFrame] = Encoder.instance {
    case Welcome(grant, info, gate) =>
      Json.fromJsonObject(PageGrant.fields(grant)
        .add("kind", "Welcome".asJson).add("info", info.asJson).add("gate", gate.asJson))
    case RoleChanged(grant) =>
      Json.fromJsonObject(PageGrant.fields(grant).add("kind", "RoleChanged".asJson))
    case Roster(rev, avatars) =>
      require(validRoster(avatars), "Duplicate account or mixed scenes in roster")
      Json.obj("kind" -> "Roster".asJson, "revision" -> rev.asJson, "avatars" -> avatars.asJson)
    case Status(rev, self, through) =>
      val base = JsonObject("kind" -> "Status".asJson, "revision" -> rev.asJson, "self" -> self.asJson)
      Json.fromJsonObject(through.fold(base)(n => base.add("resolvedThrough", n.asJson)))
    case GateChanged(gate) => Json.obj("kind" -> "GateChanged".asJson, "gate" -> gate.asJson)
    case CampusChanged => Json.obj("kind" -> "CampusChanged".asJson)
    case Relay(event) => Json.obj("kind" -> "Relay".asJson, "event" -> event.asJson)
  }

  private def readThrough(c: HCursor): Decoder.Result[Option[WalkSeq]] =
    val field = c.downField("resolvedThrough")
    field.focus match
      case None => Right(None)
      case Some(n) if n.isNumber => field.as[WalkSeq].map(Some(_))
      case Some(_) => Left(DecodingFailure("Expected WalkSeq", field.history))

  given Decoder[ServerFrame] = Decoder.instance { c =>
    def only(keys: String*): Decoder.Result[Unit] =
      val allowed = keys.toSet + "kind"
      Either.cond(c.keys.exists(_.forall(allowed.contains)), (),
        DecodingFailure("Unexpected frame field", c.history))

    c.get[String]("kind").flatMap {
      case "Welcome" => for
        _ <- only("role", "lease", "info", "gate")
        grant <- PageGrant.read(c)
        info <- c.get[WorldInfo]("info")
        gate <- c.get[AgentGate]("gate")
      yield Welcome(grant, info, gate)
      case "RoleChanged" =>
        only("role", "lease").flatMap(_ => PageGrant.read(c).map(RoleChanged.apply))
      case "Roster" => for
        _ <- only("revision", "avatars")
        rev <- c.get[AvatarRevision]("revision")
        avatars <- c.get[List[AvatarView]]("avatars")
        _ <- Either.cond(validRoster(avatars), (),
          DecodingFailure("Duplicate account or mixed scenes in roster", c.downField("avatars").history))
      yield Roster(rev, avatars)
      case "Status" => for
        _ <- only("revision", "self", "resolvedThrough")
        rev <- c.get[AvatarRevision]("revision")
        self <- c.get[SelfStatus]("self")
        through <- readThrough(c)
      yield Status(rev, self, through)
      case "GateChanged" =>
        only("gate").flatMap(_ => c.get[AgentGate]("gate").map(GateChanged.apply))
      case "CampusChanged" => only().map(_ => CampusChanged)
      case "Relay" =>
        only("event").flatMap(_ => c.get[Event]("event").map(Relay.apply))
      case _ => Left(DecodingFailure("Unknown server frame", c.history))
    }
  }

  given Schema[ServerFrame] = Schema.derived[ServerFrame]
