package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class ClearRequest(conversation: ConversationId, upTo: MessageSeq)

object ClearRequest:
  given Encoder[ClearRequest] = deriveEncoder[ClearRequest]
  given Decoder[ClearRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[ClearRequest])
  given Schema[ClearRequest] = Schema.derived[ClearRequest]
