package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class Route(target: Tile, remaining: Int)

object Route:
  private[services] def checked(v: Route): Either[String, Route] =
    Either.cond(
      v.remaining >= 0,
      v, "Invalid Route")

  given Encoder[Route] =
    JsonConventions.checkedEncoder(deriveEncoder[Route], checked)
  given Decoder[Route] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Route]).emap(checked)
  given Schema[Route] =
    Schema.derived[Route]
      .modify(_.remaining)(_.validate(Validator.min(0)))
