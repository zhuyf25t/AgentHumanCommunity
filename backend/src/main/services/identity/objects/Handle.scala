package services.identity.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema, Validator}

final case class Handle private (value: String):
  require(Handle.valid(value), "Invalid Handle")
  override def toString: String = value

object Handle:
  private[services] val pattern = "^[a-z0-9_]{3,20}$"
  private val syntax = pattern.r
  private def valid(s: String): Boolean = s != null && syntax.matches(s)

  def parse(raw: String): Either[String, Handle] =
    Either.cond(valid(raw), Handle(raw), "Invalid Handle")

  given Encoder[Handle] = Encoder.encodeString.contramap(_.value)
  given Decoder[Handle] = Decoder.decodeString.emap(parse)
  given Schema[Handle] = JsonConventions.named(
    Schema.schemaForString.validate(Validator.pattern(pattern))
      .map[Handle](s => parse(s).toOption)(_.value),
    "identity", "Handle")
  private[services] given Meta[Handle] =
    Meta.StringMeta.tiemap[Handle](parse)(_.value)
  given Ordering[Handle] = Ordering.by(_.value)
  given Codec.PlainCodec[Handle] =
    Codec.string.mapEither(parse)(_.value)
      .schema(summon[Schema[Handle]])
