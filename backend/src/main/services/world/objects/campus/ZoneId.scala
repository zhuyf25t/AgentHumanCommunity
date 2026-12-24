package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class ZoneId private (value: String):
  require(ZoneId.valid(value), "Invalid ZoneId")
  override def toString: String = value

object ZoneId:
  private val pattern = "^[a-z0-9]+(-[a-z0-9]+)*$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  def parse(raw: String): Either[String, ZoneId] =
    Either.cond(valid(raw), ZoneId(raw), "Invalid ZoneId")

  given Encoder[ZoneId] = Encoder.encodeString.contramap(_.value)
  given Decoder[ZoneId] = Decoder.decodeString.emap(parse)
  given Schema[ZoneId] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[ZoneId](s => parse(s).toOption)(_.value),
    "world", "ZoneId")
