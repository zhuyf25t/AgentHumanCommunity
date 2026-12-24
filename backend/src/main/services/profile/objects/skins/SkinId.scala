package services.profile.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class SkinId private (value: String):
  require(SkinId.valid(value), "Invalid SkinId")
  override def toString: String = value

object SkinId:
  private val pattern = "^[a-z0-9]+([._-][a-z0-9]+)*$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  val default: SkinId = SkinId("default")
  def parse(raw: String): Either[String, SkinId] =
    Either.cond(valid(raw), SkinId(raw), "Invalid SkinId")

  given Encoder[SkinId] = Encoder.encodeString.contramap(_.value)
  given Decoder[SkinId] = Decoder.decodeString.emap(parse)
  given Schema[SkinId] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[SkinId](s => parse(s).toOption)(_.value),
    "profile", "SkinId")
  private[profile] given Meta[SkinId] =
    Meta.StringMeta.tiemap[SkinId](parse)(_.value)
