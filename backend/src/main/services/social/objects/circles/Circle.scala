package services.social.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.chat.objects.{ConversationId}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import services.world.objects.{Location, SceneId, Tile}
import sttp.tapir.{Schema}

final case class Circle(
  id: CircleId,
  conversation: ConversationId,
  creator: AccountId,
  center: Location,
  name: ChannelName,
  phase: CirclePhase,
  members: List[AccountId]
)

object Circle:
  private final case class Wire(
    id: CircleId,
    conversation: ConversationId,
    creator: AccountId,
    scene: SceneId,
    center: Tile,
    name: ChannelName,
    phase: CirclePhase,
    members: List[AccountId]
  )

  private def read(w: Wire): Circle =
    Circle(w.id, w.conversation, w.creator, Location(w.scene, w.center), w.name, w.phase, w.members)
  private def write(v: Circle): Wire =
    Wire(v.id, v.conversation, v.creator, v.center.scene, v.center.tile, v.name, v.phase, v.members)

  private[services] def checked(v: Circle): Either[String, Circle] =
    Either.cond(v.members.distinct.size == v.members.size,
      v, "Duplicate circle member")

  given Encoder[Circle] =
    JsonConventions.checkedEncoder(deriveEncoder[Wire].contramap[Circle](write), checked)
  given Decoder[Circle] =
    JsonConventions.closedRecord(ConfiguredDecoder.derived[Wire]).map(read).emap(checked)
  given Schema[Circle] =
    Schema.derived[Wire].map(w => Some(read(w)))(write)
      .name(Schema.SName("Circle"))
