package services.chat.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema}

final case class ConversationId private (value: UUID):
  require(value != null, "Invalid ConversationId")
  override def toString: String = value.toString

object ConversationId:
  private[services] def fromGenerated(raw: UUID): ConversationId = ConversationId(raw)
  private def parse(raw: String): Either[String, ConversationId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(ConversationId(_)).toRight("Invalid ConversationId")

  given Encoder[ConversationId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[ConversationId] = Decoder.decodeString.emap(parse)
  given Schema[ConversationId] =
    JsonConventions.named(Schema.schemaForUUID.as[ConversationId], "chat", "ConversationId")
  given Codec.PlainCodec[ConversationId] =
    Codec.string.mapEither(parse)(_.value.toString)
      .schema(summon[Schema[ConversationId]])

  private[services] given Meta[ConversationId] =
    doobie.postgres.implicits.UuidType
      .timap[ConversationId](ConversationId(_))(_.value)
  private[services] given Meta[List[ConversationId]] =
    doobie.postgres.implicits.unliftedUUIDArrayType
      .timap[List[ConversationId]](_.iterator.map(ConversationId(_)).toList)(_.iterator.map(_.value).toArray)

  given Ordering[ConversationId] = Ordering.by(_.value.toString)
