package services.agent.objects

import io.circe.{Decoder, Encoder}
import java.util.UUID
import scala.util.Try
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.Schema

final case class AskId private (value: UUID):
  require(value != null, "Invalid AskId")
  override def toString: String = value.toString

object AskId:
  private[agent] def fromGenerated(raw: UUID): AskId = AskId(raw)
  private[agent] def fromRetryKey(key: IdempotencyKey): AskId = AskId(key.value)
  private def parse(raw: String): Either[String, AskId] =
    Try(UUID.fromString(raw)).toOption
      .filter(_.toString.equalsIgnoreCase(raw))
      .map(AskId(_)).toRight("Invalid AskId")

  given Encoder[AskId] = Encoder.encodeUUID.contramap(_.value)
  given Decoder[AskId] = Decoder.decodeString.emap(parse)
  given Schema[AskId] =
    JsonConventions.named(Schema.schemaForUUID.as[AskId], "agent", "AskId")
