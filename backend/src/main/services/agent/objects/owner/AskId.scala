package services.agent.objects

import io.circe.{Decoder, Encoder}
import java.util.{UUID}
import scala.util.{Try}
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

opaque type AskId = UUID

object AskId:
  private[agent] def fromGenerated(raw: UUID): AskId = raw
  private[agent] def fromRetryKey(key: IdempotencyKey): Either[String, AskId] =
    parse(key.toString)
  private def parse(raw: String): Either[String, AskId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .toRight("Invalid AskId")

  given Encoder[AskId] = Encoder.encodeUUID.contramap(id => id)
  given Decoder[AskId] = Decoder.decodeString.emap(parse)
  given Schema[AskId] =
    JsonConventions.named(Schema.schemaForUUID.as[AskId], "agent", "AskId")
