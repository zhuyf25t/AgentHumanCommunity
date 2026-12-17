package services.social.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type CircleId = UUID

object CircleId:
  private[social] def fromGenerated(raw: UUID): CircleId = raw
  private def parse(raw: String): Either[String, CircleId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid CircleId")

  given Encoder[CircleId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[CircleId] = Decoder.decodeString.emap(parse)
  given Schema[CircleId] =
    JsonConventions.named(Schema.schemaForUUID.as[CircleId], "social", "CircleId")

  private[services] given Meta[CircleId] =
    doobie.postgres.implicits.UuidType
      .timap[CircleId](raw => raw)(id => id)

  private[social] def fromTarget(raw: UUID): CircleId = raw
  private[social] def bindTarget(id: CircleId): UUID = id
