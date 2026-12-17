package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{Tile}
import sttp.tapir.{Schema, Validator}

final case class Crowd(center: Tile, count: Int)

object Crowd:
  private[services] def checked(v: Crowd): Either[String, Crowd] =
    Either.cond(
      v.count >= 1,
      v, "Invalid Crowd")

  given Encoder[Crowd] =
    JsonConventions.checkedEncoder(deriveEncoder[Crowd], checked)
  given Decoder[Crowd] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Crowd]).emap(checked)
  given Schema[Crowd] =
    Schema.derived[Crowd]
      .modify(_.count)(_.validate(Validator.min(1)))
