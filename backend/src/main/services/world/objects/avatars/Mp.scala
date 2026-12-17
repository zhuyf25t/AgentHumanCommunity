package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type Mp = Double

object Mp:
  val zero: Mp = 0.0
  def parse(value: Double): Either[String, Mp] =
    Either.cond(value.isFinite && value >= 0.0, value, "Invalid Mp")
  private[world] inline def literal(inline value: Double): Mp =
    inline if value >= 0.0 && value <= 1.7976931348623157E308 then value
    else scala.compiletime.error("Invalid Mp literal")
  extension (v: Mp) private[world] def toDouble: Double = v

  given Encoder[Mp] = Encoder.encodeDouble.contramap(identity)
  given Decoder[Mp] = JsonConventions.strictDouble.emap(parse)
  given Schema[Mp] =
    JsonConventions.named(Schema.schemaForDouble.as[Mp].validate(Validator.min(0.0)),
      "world", "Mp")
