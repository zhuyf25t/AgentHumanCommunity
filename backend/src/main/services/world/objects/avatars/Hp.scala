package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type Hp = Int

object Hp:
  val zero: Hp = 0
  def parse(value: Int): Either[String, Hp] =
    Either.cond(value >= 0, value, "Invalid Hp")
  private[world] inline def literal(inline value: Int): Hp =
    inline if value >= 0 then value
    else scala.compiletime.error("Invalid Hp literal")
  extension (v: Hp) private[world] def toInt: Int = v

  given Encoder[Hp] = Encoder.encodeInt.contramap(identity)
  given Decoder[Hp] = JsonConventions.strictInt.emap(parse)
  given Schema[Hp] =
    JsonConventions.named(Schema.schemaForInt.as[Hp].validate(Validator.min(0)),
      "world", "Hp")
