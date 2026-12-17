package services.chat.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema}

opaque type ConversationId = UUID

object ConversationId:
  private[services] def fromGenerated(raw: UUID): ConversationId = raw
  private def parse(raw: String): Either[String, ConversationId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid ConversationId")

  given Encoder[ConversationId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[ConversationId] = Decoder.decodeString.emap(parse)
  given Schema[ConversationId] =
    JsonConventions.named(Schema.schemaForUUID.as[ConversationId], "chat", "ConversationId")
  given Codec.PlainCodec[ConversationId] =
    Codec.string.mapEither(parse)(_.toString)
      .schema(summon[Schema[ConversationId]])

  private[services] given Meta[ConversationId] =
    doobie.postgres.implicits.UuidType
      .timap[ConversationId](raw => raw)(id => id)
  private[services] given Meta[List[ConversationId]] =
    doobie.postgres.implicits.unliftedUUIDArrayType
      .timap[List[ConversationId]](_.toList)(_.toArray)
  given Ordering[ConversationId] = Ordering.by[ConversationId, String](_.toString)
