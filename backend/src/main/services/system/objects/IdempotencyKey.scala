package services.system.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import sttp.tapir.{Codec, Schema}

final case class IdempotencyKey private (value: UUID):
  require(value != null, "Invalid IdempotencyKey")
  override def toString: String = value.toString

object IdempotencyKey:
  private[services] def fromGenerated(raw: UUID): IdempotencyKey = IdempotencyKey(raw)
  def parse(raw: String): Either[String, IdempotencyKey] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(IdempotencyKey(_)).toRight("Invalid IdempotencyKey")

  given Encoder[IdempotencyKey] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[IdempotencyKey] = Decoder.decodeString.emap(parse)
  given Schema[IdempotencyKey] =
    JsonConventions.named(Schema.schemaForUUID.as[IdempotencyKey], "system", "IdempotencyKey")
  given Codec.PlainCodec[IdempotencyKey] =
    Codec.string.mapEither(parse)(_.value.toString)
      .schema(summon[Schema[IdempotencyKey]])

  private[services] given Meta[IdempotencyKey] =
    doobie.postgres.implicits.UuidType
      .timap[IdempotencyKey](IdempotencyKey(_))(_.value)
