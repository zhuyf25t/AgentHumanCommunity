package services.social.objects

import doobie.{Meta}
import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

opaque type GroupId = UUID

object GroupId:
  private[social] def fromGenerated(raw: UUID): GroupId = raw
  private def parse(raw: String): Either[String, GroupId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid GroupId")

  given Encoder[GroupId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[GroupId] = Decoder.decodeString.emap(parse)
  given Schema[GroupId] =
    JsonConventions.named(Schema.schemaForUUID.as[GroupId], "social", "GroupId")

  private[services] given Meta[GroupId] =
    doobie.postgres.implicits.UuidType
      .timap[GroupId](raw => raw)(id => id)

  private[social] def fromTarget(raw: UUID): GroupId = raw
  private[social] def bindTarget(id: GroupId): UUID = id
