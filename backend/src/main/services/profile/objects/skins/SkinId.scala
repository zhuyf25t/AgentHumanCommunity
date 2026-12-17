package services.profile.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type SkinId = String

object SkinId:
  val default: SkinId = "default"

  private val pattern = "^[a-z0-9]+([._-][a-z0-9]+)*$"
  def parse(raw: String): Either[String, SkinId] =
    Either.cond(raw.matches(pattern), raw, "Invalid SkinId")

  given Encoder[SkinId] = Encoder.encodeString.contramap(identity)
  given Decoder[SkinId] = Decoder.decodeString.emap(parse)
  given Schema[SkinId] =
    JsonConventions.named(
      Schema.schemaForString.as[SkinId].validate(Validator.pattern(pattern)),
      "profile", "SkinId"
    )
  private[profile] given Meta[SkinId] =
    Meta.StringMeta.tiemap[SkinId](parse)(identity)
