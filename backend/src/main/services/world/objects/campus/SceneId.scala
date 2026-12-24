package services.world.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

final case class SceneId private (value: String):
  require(SceneId.valid(value), "Invalid SceneId")
  override def toString: String = value

object SceneId:
  private val pattern = "^[a-z0-9]+(-[a-z0-9]+)*$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  def parse(raw: String): Either[String, SceneId] =
    Either.cond(valid(raw), SceneId(raw), "Invalid SceneId")

  given Encoder[SceneId] = Encoder.encodeString.contramap(_.value)
  given Decoder[SceneId] = Decoder.decodeString.emap(parse)
  given Schema[SceneId] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[SceneId](s => parse(s).toOption)(_.value),
    "world", "SceneId")
  private[services] given Meta[SceneId] =
    Meta.StringMeta.tiemap[SceneId](parse)(_.value)
