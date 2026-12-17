package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.identity.objects.{Handle}
import services.social.objects.{ChannelName, CircleId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{BodyDoneReason, Hp, WorldRevision}
import sttp.tapir.{Schema, Validator}

enum AgentEvent:
  case Approached(handle: Handle)
  case Left(handle: Handle)
  case Invited(invite: InviteBrief)
  case Said(conversation: ConversationId, place: ChatPlace, line: Line)
  case Digest(conversation: ConversationId, place: ChatPlace, lines: List[Line], skipped: Int)
  case CircleChanged(circle: CircleId, name: ChannelName, stage: Option[CircleStage])
  case Hit(by: Handle, hp: Hp)
  case BodyDone(revision: WorldRevision, reason: BodyDoneReason)
  case Answered(ask: AskId, outcome: AskOutcome)

object AgentEvent:
  private[agent] val digestLineLimit = 20

  private[services] def checked(v: AgentEvent): Either[String, AgentEvent] =
    v match
      case Digest(_, _, lines, skipped) =>
        Either.cond(
          lines.nonEmpty && lines.sizeIs <= digestLineLimit &&
          Line.strictlyIncreasing(lines) && skipped >= 0,
          v, "Invalid digest lines or skipped count")
      case Invited(invite) => InviteBrief.checked(invite).map(_ => v)
      case Approached(_) | Left(_) | Said(_, _, _) |
           CircleChanged(_, _, _) | Hit(_, _) | BodyDone(_, _) |
           Answered(_, _) => Right(v)

  given Encoder[AgentEvent] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(ConfiguredEncoder.derived[AgentEvent]), checked)
  given Decoder[AgentEvent] =
    given Decoder[Int] = JsonConventions.strictInt
    JsonConventions.rejectNullFields(
      ConfiguredDecoder.derived[AgentEvent]).emap(checked)
  private given Schema[Digest] =
    Schema.derived[Digest]
      .modify(_.lines)(_.validate(Validator.minSize(1)).validate(Validator.maxSize(digestLineLimit)))
      .modify(_.skipped)(_.validate(Validator.min(0)))
  given Schema[AgentEvent] = Schema.derived[AgentEvent]
