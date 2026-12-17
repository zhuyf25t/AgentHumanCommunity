package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class ReadRequest(conversation: ConversationId, upTo: MessageSeq)

object ReadRequest:
  given Encoder[ReadRequest] = deriveEncoder[ReadRequest]
  given Decoder[ReadRequest] = JsonConventions.closedRecord(ConfiguredDecoder.derived[ReadRequest])
  given Schema[ReadRequest] = Schema.derived[ReadRequest]
