package services.world.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

opaque type SceneId = String

object SceneId:
  private val pattern = "^[a-z0-9]+(-[a-z0-9]+)*$"
  def parse(raw: String): Either[String, SceneId] =
    Either.cond(raw.matches(pattern), raw, "Invalid SceneId")

  given Encoder[SceneId] = Encoder.encodeString.contramap(identity)
  given Decoder[SceneId] = Decoder.decodeString.emap(parse)
  given Schema[SceneId] = JsonConventions.named(
    Schema.schemaForString.as[SceneId].validate(Validator.pattern(pattern)),
    "world", "SceneId")
  private[services] given Meta[SceneId] =
    Meta.StringMeta.tiemap[SceneId](parse)(identity)
