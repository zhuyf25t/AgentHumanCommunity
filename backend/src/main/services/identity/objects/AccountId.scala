package services.identity.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema}

final case class AccountId private (value: UUID):
  require(value != null, "Invalid AccountId")
  override def toString: String = value.toString

object AccountId:
  private[identity] def fromGenerated(raw: UUID): AccountId = AccountId(raw)
  private def parse(raw: String): Either[String, AccountId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(AccountId(_)).toRight("Invalid AccountId")

  given Encoder[AccountId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[AccountId] = Decoder.decodeString.emap(parse)
  given Schema[AccountId] =
    JsonConventions.named(Schema.schemaForUUID.as[AccountId], "identity", "AccountId")
  given Codec.PlainCodec[AccountId] =
    Codec.string.mapEither(parse)(_.value.toString)
      .schema(summon[Schema[AccountId]])

  private[services] given Meta[AccountId] =
    doobie.postgres.implicits.UuidType
      .timap[AccountId](AccountId(_))(_.value)
  private[services] given Meta[List[AccountId]] =
    doobie.postgres.implicits.unliftedUUIDArrayType
      .timap[List[AccountId]](_.iterator.map(AccountId(_)).toList)(_.iterator.map(_.value).toArray)

  given Ordering[AccountId] = Ordering.by(_.value.toString)
