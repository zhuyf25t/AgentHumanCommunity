package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder, ConfiguredEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.identity.objects.{Handle}
import services.social.objects.{ChannelName, CircleId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{BodyDoneReason, Hp, AvatarRevision}
import sttp.tapir.Schema

enum AgentEvent:
  case Approached(handle: Handle)
  case Left(handle: Handle)
  case Invited(invite: InviteBrief)
  case Said(conversation: ConversationId, label: ConversationLabel, line: Line)
  case CircleChanged(circle: CircleId, name: ChannelName, stage: Option[CircleStage])
  case Hit(by: Handle, hp: Hp)
  case BodyDone(revision: AvatarRevision, reason: BodyDoneReason)
  case Answered(ask: AskId, outcome: AskOutcome)

object AgentEvent:
  private[services] def checked(v: AgentEvent): Either[String, AgentEvent] =
    v match
      case Invited(invite) => InviteBrief.checked(invite).map(_ => v)
      case Approached(_) | Left(_) | Said(_, _, _) |
           CircleChanged(_, _, _) | Hit(_, _) | BodyDone(_, _) |
           Answered(_, _) => Right(v)

  given Encoder[AgentEvent] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(ConfiguredEncoder.derived[AgentEvent]), checked)
  given Decoder[AgentEvent] =
    JsonConventions.rejectNullFields(
      ConfiguredDecoder.derived[AgentEvent]).emap(checked)
  given Schema[AgentEvent] = Schema.derived[AgentEvent]
