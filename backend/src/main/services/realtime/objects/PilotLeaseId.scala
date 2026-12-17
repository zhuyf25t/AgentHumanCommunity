package services.realtime.objects

import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema}

opaque type PilotLeaseId = UUID

object PilotLeaseId:
  private[realtime] def issued(id: UUID): PilotLeaseId = id
  private def parse(raw: String): Either[String, PilotLeaseId] =
    Try(UUID.fromString(raw)).toOption.filter(_.toString == raw)
      .toRight("Invalid PilotLeaseId")

  given Encoder[PilotLeaseId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[PilotLeaseId] = Decoder.decodeString.emap(parse)
  given Schema[PilotLeaseId] = JsonConventions.named(
    Schema.schemaForUUID.as[PilotLeaseId], "realtime", "PilotLeaseId")
  given Codec.PlainCodec[PilotLeaseId] =
    Codec.string.mapEither(parse)(_.toString)
      .schema(summon[Schema[PilotLeaseId]])
