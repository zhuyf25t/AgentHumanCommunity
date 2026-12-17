package services.identity.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema, Validator}

opaque type Handle = String

object Handle:
  private[services] val pattern = "^[a-z0-9_]{3,20}$"
  def parse(raw: String): Either[String, Handle] =
    Either.cond(raw.matches(pattern), raw, "Invalid Handle")

  given Encoder[Handle] = Encoder.encodeString.contramap(identity)
  given Decoder[Handle] = Decoder.decodeString.emap(parse)
  given Schema[Handle] =
    JsonConventions.named(Schema.schemaForString.as[Handle].validate(Validator.pattern(pattern)), "identity", "Handle")
  private[services] given Meta[Handle] =
    Meta.StringMeta.tiemap[Handle](parse)(identity)
  given Ordering[Handle] = Ordering.String
  given Codec.PlainCodec[Handle] =
    Codec.string.mapEither(parse)(s => s)
      .schema(summon[Schema[Handle]])
