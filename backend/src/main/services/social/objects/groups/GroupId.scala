package services.social.objects

import doobie.Meta
import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.Schema

final case class GroupId private (value: UUID):
  require(value != null, "Invalid GroupId")
  override def toString: String = value.toString

object GroupId:
  private[social] def fromGenerated(raw: UUID): GroupId = GroupId(raw)
  private def parse(raw: String): Either[String, GroupId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(GroupId(_)).toRight("Invalid GroupId")

  given Encoder[GroupId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[GroupId] = Decoder.decodeString.emap(parse)
  given Schema[GroupId] =
    JsonConventions.named(Schema.schemaForUUID.as[GroupId], "social", "GroupId")

  private[services] given Meta[GroupId] =
    doobie.postgres.implicits.UuidType
      .timap[GroupId](GroupId(_))(_.value)

  private[social] def fromTarget(raw: UUID): GroupId = GroupId(raw)
  private[social] def bindTarget(id: GroupId): UUID = id.value
