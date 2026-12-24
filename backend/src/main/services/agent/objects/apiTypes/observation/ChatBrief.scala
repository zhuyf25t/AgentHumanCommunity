package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class ChatBrief(
  conversation: ConversationId,
  label: ConversationLabel,
  unread: Int,
  lines: List[Line]
)

object ChatBrief:
  private[agent] val lineLimit = 3

  private[services] def checked(v: ChatBrief): Either[String, ChatBrief] =
    Either.cond(
      v.unread >= 1 &&
      v.lines.nonEmpty && v.lines.sizeIs <= lineLimit &&
      v.lines.sizeIs <= v.unread &&
      Line.strictlyIncreasing(v.lines),
      v, "Invalid ChatBrief")

  given Encoder[ChatBrief] =
    JsonConventions.checkedEncoder(deriveEncoder[ChatBrief], checked)
  given Decoder[ChatBrief] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.closedRecord(ConfiguredDecoder.derived[ChatBrief]).emap(checked)
  given Schema[ChatBrief] =
    Schema.derived[ChatBrief]
      .modify(_.unread)(_.validate(Validator.min(1)))
      .modify(_.lines)(_.validate(Validator.minSize(1)).validate(Validator.maxSize(lineLimit)))
