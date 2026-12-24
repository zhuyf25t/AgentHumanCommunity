package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{ActorKind}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema, Validator}

final case class Presence(
  delegation: ActorKind, manualUntil: Option[Timestamp],
  scene: Option[SceneId], revision: AvatarRevision,
  worldPages: Int, browserGraceUntil: Option[Timestamp],
  agentLastSeen: Option[Timestamp]
)

object Presence:
  private[services] def checked(v: Presence): Either[String, Presence] =
    Either.cond(
      v.worldPages >= 0,
      v, "Invalid Presence")

  given Encoder[Presence] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[Presence]), checked)
  given Decoder[Presence] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[Presence])).emap(checked)
  given Schema[Presence] =
    Schema.derived[Presence]
      .modify(_.worldPages)(_.validate(Validator.min(0)))
