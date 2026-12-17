package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions, Timestamp}
import sttp.tapir.{Schema}

final case class Message(
  conversation: ConversationId,
  seq: MessageSeq,
  author: Author,
  body: MessageBody,
  flags: List[RiskFlag],
  sentAt: Timestamp
):
  require(seq != MessageSeq.zero, "Posted messages start at 1")

object Message:
  private[chat] val historyLimit = 50

  given Encoder[Message] = deriveEncoder[Message]
  given Decoder[Message] =
    given Decoder[MessageSeq] = MessageSeq.postedDecoder
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Message])
  given Schema[Message] = Schema.derived[Message].modify(_.seq)(
    _ => MessageSeq.postedSchema)
