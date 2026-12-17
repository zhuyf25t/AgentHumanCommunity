package services.community.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class GlobalChatPage(
  epoch: GlobalEpoch,
  lines: List[GlobalLine],
  gate: GlobalSpeechGate
)

object GlobalChatPage:
  private[community] val lineLimit = 200

  private[services] def checked(v: GlobalChatPage): Either[String, GlobalChatPage] =
    Either.cond(
      v.lines.sizeIs <= lineLimit &&
      v.lines.forall(line => line.epoch == v.epoch && GlobalLine.checked(line).isRight) &&
      v.lines.zip(v.lines.drop(1)).forall { case (a, b) => a.seq < b.seq },
      v, "Invalid GlobalChatPage")

  given Encoder[GlobalChatPage] =
    JsonConventions.checkedEncoder(deriveEncoder[GlobalChatPage], checked)
  given Decoder[GlobalChatPage] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[GlobalChatPage]).emap(checked)
  given Schema[GlobalChatPage] =
    Schema.derived[GlobalChatPage]
      .modify(_.lines)(_.validate(Validator.maxSize(lineLimit)))
