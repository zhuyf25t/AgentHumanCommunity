package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.social.objects.{CircleId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{BodyMode, Hp, Mp, SceneId, Tile, AvatarRevision}
import sttp.tapir.{Schema, Validator}

final case class MeBrief(
  scene: SceneId,
  tile: Tile,
  revision: AvatarRevision,
  place: Option[String],
  mp: Mp,
  hp: Option[Hp],
  cooldownSec: Option[Int],
  body: BodyMode,
  inCircle: Option[CircleId]
)

object MeBrief:
  private[services] def checked(v: MeBrief): Either[String, MeBrief] =
    Either.cond(
      v.cooldownSec.forall(_ >= 1),
      v, "Invalid MeBrief")

  given Encoder[MeBrief] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[MeBrief]), checked)
  given Decoder[MeBrief] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[MeBrief])).emap(checked)
  given Schema[MeBrief] =
    given Schema[Int] = Schema.schemaForInt.validate(Validator.min(1))
    Schema.derived[MeBrief]
