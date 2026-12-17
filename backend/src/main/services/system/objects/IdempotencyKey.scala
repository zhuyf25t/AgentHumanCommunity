package services.system.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import sttp.tapir.{Codec, Schema}

opaque type IdempotencyKey = UUID

object IdempotencyKey:
  private[services] def fromGenerated(raw: UUID): IdempotencyKey = raw
  def parse(raw: String): Either[String, IdempotencyKey] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid IdempotencyKey")

  given Encoder[IdempotencyKey] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[IdempotencyKey] = Decoder.decodeString.emap(parse)
  given Schema[IdempotencyKey] =
    JsonConventions.named(Schema.schemaForUUID.as[IdempotencyKey], "system", "IdempotencyKey")
  given Codec.PlainCodec[IdempotencyKey] =
    Codec.string.mapEither(parse)(_.toString)
      .schema(summon[Schema[IdempotencyKey]])

  private[services] given Meta[IdempotencyKey] =
    doobie.postgres.implicits.UuidType
      .timap[IdempotencyKey](raw => raw)(id => id)
