package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.social.objects.{ChannelName, CircleId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema, Validator}

final case class CircleBrief(
  id: CircleId,
  name: ChannelName,
  stage: CircleStage,
  members: Int,
  dist: Int,
  dir: Dir8,
  conversation: Option[ConversationId]
):
  def mine: Boolean = conversation.isDefined

object CircleBrief:
  private[services] def checked(v: CircleBrief): Either[String, CircleBrief] =
    Either.cond(
      v.members >= 0 &&
      v.dist >= 0,
      v, "Invalid CircleBrief")

  given Encoder[CircleBrief] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[CircleBrief]), checked)
  given Decoder[CircleBrief] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[CircleBrief])).emap(checked)
  given Schema[CircleBrief] =
    Schema.derived[CircleBrief]
      .modify(_.members)(_.validate(Validator.min(0)))
      .modify(_.dist)(_.validate(Validator.min(0)))
