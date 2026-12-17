package services.chat.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class InboxEntry(
  conversation: ConversationId,
  channel: ConversationKind,
  unread: Int,
  last: Option[Message]
)

object InboxEntry:
  private[services] def checked(v: InboxEntry): Either[String, InboxEntry] =
    Either.cond(
      v.unread >= 0 &&
      v.last.fold(v.unread == 0)(_.conversation == v.conversation),
      v, "Invalid InboxEntry")

  given Encoder[InboxEntry] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[InboxEntry]), checked)
  given Decoder[InboxEntry] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[InboxEntry])).emap(checked)
  given Schema[InboxEntry] =
    Schema.derived[InboxEntry]
      .modify(_.unread)(_.validate(Validator.min(0)))
