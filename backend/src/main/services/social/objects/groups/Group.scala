package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{GameRules}
import sttp.tapir.{Schema, Validator}

final case class Group(
  id: GroupId,
  conversation: ConversationId,
  name: ChannelName,
  owner: AccountId,
  members: List[AccountId],
  phase: GroupPhase
)

object Group:
  private[services] def checked(v: Group): Either[String, Group] =
    val xs = v.members
    val validPhase = v.phase match
      case GroupPhase.Voting(_, needed) =>
        xs.nonEmpty && needed > 0 && needed <= GameRules.groupMemberLimit
      case GroupPhase.Active => xs.sizeIs >= GameRules.groupMinMembers
      case GroupPhase.Dissolved => true
    Either.cond(
      validPhase && xs.sizeIs <= GameRules.groupMemberLimit &&
      xs.distinct.size == xs.size && (xs.isEmpty || xs.contains(v.owner)),
      v, "Invalid group membership")

  given Encoder[Group] =
    JsonConventions.checkedEncoder(deriveEncoder[Group], checked)
  given Decoder[Group] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Group]).emap(checked)
  given Schema[Group] =
    Schema.derived[Group]
      .modify(_.members)(_.validate(Validator.maxSize(GameRules.groupMemberLimit)))
