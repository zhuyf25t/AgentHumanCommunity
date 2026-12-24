package services.world.objects

import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Schema, Validator}

/** 某个账号当前的操作凭据。换场景、改变控制权等操作使旧指令失效，普通迈步不会逐帧更换。 */
final case class AvatarRevision private (value: String):
  require(AvatarRevision.valid(value), "Invalid AvatarRevision")
  override def toString: String = value

object AvatarRevision:
  private val pattern = "^[0-9a-f]{32}$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  def parse(raw: String): Either[String, AvatarRevision] =
    Either.cond(valid(raw), AvatarRevision(raw), "Invalid AvatarRevision")

  given Encoder[AvatarRevision] = Encoder.encodeString.contramap(_.value)
  given Decoder[AvatarRevision] = Decoder.decodeString.emap(parse)
  given Schema[AvatarRevision] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[AvatarRevision](s => parse(s).toOption)(_.value),
    "world", "AvatarRevision")
