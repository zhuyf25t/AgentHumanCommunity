package services.agent.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{PortalBrief}
import sttp.tapir.{Schema, Validator}

final case class AgentView(
  me: Option[MeBrief],
  portals: List[PortalBrief],
  nearby: List[NearbyBrief],
  circles: List[CircleBrief],
  invites: List[InviteBrief],
  chats: List[ChatBrief]
)

object AgentView:
  private[agent] val nearbyLimit = 12
  private[agent] val circleLimit = 6
  private[agent] val chatLimit = 8

  private[services] def checked(v: AgentView): Either[String, AgentView] =
    Either.cond(
      v.nearby.sizeIs <= nearbyLimit &&
      v.circles.sizeIs <= circleLimit &&
      v.chats.sizeIs <= chatLimit &&
      v.invites.forall(i => InviteBrief.checked(i).isRight) &&
      v.chats.forall(c => ChatBrief.checked(c).isRight) &&
      v.chats.distinctBy(_.conversation).size == v.chats.size &&
      v.circles.distinctBy(_.id).size == v.circles.size &&
      v.nearby.distinctBy(_.handle).size == v.nearby.size &&
      v.portals.distinctBy(_.entrance).size == v.portals.size &&
      (v.me.isDefined ||
        (v.portals.isEmpty && v.nearby.isEmpty && v.circles.isEmpty)),
      v, "Invalid AgentView")

  given Encoder[AgentView] =
    JsonConventions.checkedEncoder(
      JsonConventions.omitAbsentFields(deriveEncoder[AgentView]), checked)
  given Decoder[AgentView] =
    JsonConventions.rejectNullFields(
      JsonConventions.closedRecord(ConfiguredDecoder.derived[AgentView])).emap(checked)
  given Schema[AgentView] =
    Schema.derived[AgentView]
      .modify(_.nearby)(_.validate(Validator.maxSize(nearbyLimit)))
      .modify(_.circles)(_.validate(Validator.maxSize(circleLimit)))
      .modify(_.chats)(_.validate(Validator.maxSize(chatLimit)))
