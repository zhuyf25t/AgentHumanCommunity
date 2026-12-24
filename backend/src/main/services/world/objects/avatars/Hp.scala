package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class Hp private (value: Int):
  require(Hp.valid(value), "Invalid Hp")
  override def toString: String = value.toString
  private[world] def toInt: Int = value

object Hp:
  private def valid(value: Int): Boolean = value >= 0

  val zero: Hp = Hp(0)
  def parse(value: Int): Either[String, Hp] =
    Either.cond(valid(value), Hp(value), "Invalid Hp")

  private[world] inline def literal(inline value: Int): Hp =
    inline if value >= 0 then Hp(value)
    else scala.compiletime.error("Invalid Hp literal")

  given Encoder[Hp] = Encoder.encodeInt.contramap(_.value)
  given Decoder[Hp] = JsonConventions.strictInt.emap(parse)
  given Schema[Hp] =
    JsonConventions.named(Schema.schemaForInt.validate(Validator.min(0))
      .map[Hp](n => parse(n).toOption)(_.value),
      "world", "Hp")
