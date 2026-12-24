package services.social.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class CircleId private (value: UUID):
  require(value != null, "Invalid CircleId")
  override def toString: String = value.toString

object CircleId:
  private[social] def fromGenerated(raw: UUID): CircleId = CircleId(raw)
  private def parse(raw: String): Either[String, CircleId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(CircleId(_)).toRight("Invalid CircleId")

  given Encoder[CircleId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[CircleId] = Decoder.decodeString.emap(parse)
  given Schema[CircleId] =
    JsonConventions.named(Schema.schemaForUUID.as[CircleId], "social", "CircleId")

  private[services] given Meta[CircleId] =
    doobie.postgres.implicits.UuidType
      .timap[CircleId](CircleId(_))(_.value)
