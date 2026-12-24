package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class Mp private (value: Double):
  require(Mp.valid(value), "Invalid Mp")
  override def toString: String = value.toString
  private[world] def toDouble: Double = value

object Mp:
  private def valid(value: Double): Boolean = value.isFinite && value >= 0.0

  val zero: Mp = Mp(0.0)
  def parse(value: Double): Either[String, Mp] =
    Either.cond(valid(value), Mp(value), "Invalid Mp")

  private[world] inline def literal(inline value: Double): Mp =
    inline if value >= 0.0 && value <= 1.7976931348623157E308 then Mp(value)
    else scala.compiletime.error("Invalid Mp literal")

  given Encoder[Mp] = Encoder.encodeDouble.contramap(_.value)
  given Decoder[Mp] = JsonConventions.strictDouble.emap(parse)
  given Schema[Mp] =
    JsonConventions.named(Schema.schemaForDouble.validate(Validator.min(0.0))
      .map[Mp](n => parse(n).toOption)(_.value),
      "world", "Mp")
