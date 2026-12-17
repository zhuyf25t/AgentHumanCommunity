package services.community.objects

import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Codec, Schema}

opaque type GlobalEpoch = UUID

object GlobalEpoch:
  private[community] def fromGenerated(raw: UUID): GlobalEpoch = raw
  private def parse(raw: String): Either[String, GlobalEpoch] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid GlobalEpoch")

  given Encoder[GlobalEpoch] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[GlobalEpoch] = Decoder.decodeString.emap(parse)
  given Schema[GlobalEpoch] =
    JsonConventions.named(Schema.schemaForUUID.as[GlobalEpoch], "community", "GlobalEpoch")
  given Codec.PlainCodec[GlobalEpoch] =
    Codec.string.mapEither(parse)(_.toString)
      .schema(summon[Schema[GlobalEpoch]])
