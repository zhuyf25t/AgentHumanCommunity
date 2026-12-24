package services.realtime.objects

import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.JsonConventions
import sttp.tapir.{Codec, Schema}

final case class PilotLeaseId private (value: UUID):
  require(value != null, "Invalid PilotLeaseId")
  override def toString: String = value.toString

object PilotLeaseId:
  private[realtime] def issued(id: UUID): PilotLeaseId = PilotLeaseId(id)
  private def parse(raw: String): Either[String, PilotLeaseId] =
    Try(UUID.fromString(raw)).toOption.filter(_.toString == raw)
      .map(PilotLeaseId(_)).toRight("Invalid PilotLeaseId")

  given Encoder[PilotLeaseId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[PilotLeaseId] = Decoder.decodeString.emap(parse)
  given Schema[PilotLeaseId] = JsonConventions.named(
    Schema.schemaForUUID.as[PilotLeaseId], "realtime", "PilotLeaseId")
  given Codec.PlainCodec[PilotLeaseId] =
    Codec.string.mapEither(parse)(_.value.toString)
      .schema(summon[Schema[PilotLeaseId]])
