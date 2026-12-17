package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class ClearResult(conversation: ConversationId, clearedTo: MessageSeq)

object ClearResult:
  given Encoder[ClearResult] = deriveEncoder[ClearResult]
  given Decoder[ClearResult] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[ClearResult])
  given Schema[ClearResult] = Schema.derived[ClearResult]
