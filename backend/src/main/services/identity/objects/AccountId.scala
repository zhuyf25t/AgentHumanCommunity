package services.identity.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema}

opaque type AccountId = UUID

object AccountId:
  private[identity] def fromGenerated(raw: UUID): AccountId = raw
  private def parse(raw: String): Either[String, AccountId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid AccountId")

  given Encoder[AccountId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[AccountId] = Decoder.decodeString.emap(parse)
  given Schema[AccountId] =
    JsonConventions.named(Schema.schemaForUUID.as[AccountId], "identity", "AccountId")
  given Codec.PlainCodec[AccountId] =
    Codec.string.mapEither(parse)(_.toString)
      .schema(summon[Schema[AccountId]])

  private[services] given Meta[AccountId] =
    doobie.postgres.implicits.UuidType
      .timap[AccountId](raw => raw)(id => id)
  private[services] given Meta[List[AccountId]] =
    doobie.postgres.implicits.unliftedUUIDArrayType
      .timap[List[AccountId]](_.toList)(_.toArray)
  given Ordering[AccountId] = Ordering.by[AccountId, String](_.toString)
