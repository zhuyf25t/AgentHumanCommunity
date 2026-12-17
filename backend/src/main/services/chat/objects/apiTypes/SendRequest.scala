package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{IdempotencyKey, JsonConventions}
import sttp.tapir.{Schema}

final case class SendRequest(
  conversation: ConversationId,
  body: MessageBody,
  key: IdempotencyKey
)

object SendRequest:
  given Encoder[SendRequest] = deriveEncoder[SendRequest]
  given Decoder[SendRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[SendRequest])
  given Schema[SendRequest] = Schema.derived[SendRequest]
