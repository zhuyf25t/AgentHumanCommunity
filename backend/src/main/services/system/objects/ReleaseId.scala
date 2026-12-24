package services.system.objects

import io.circe.{Decoder, Encoder}
import sttp.tapir.{Schema, Validator}

final case class ReleaseId private (value: String):
  require(ReleaseId.valid(value), "Invalid ReleaseId")
  override def toString: String = value

object ReleaseId:
  private val pattern = "^rel-[0-9a-f]{64}$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  def parse(raw: String): Either[String, ReleaseId] =
    Either.cond(valid(raw), ReleaseId(raw), "Invalid ReleaseId")

  given Encoder[ReleaseId] = Encoder.encodeString.contramap(_.value)
  given Decoder[ReleaseId] = Decoder.decodeString.emap(parse)
  given Schema[ReleaseId] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[ReleaseId](s => parse(s).toOption)(_.value),
    "system", "ReleaseId")
