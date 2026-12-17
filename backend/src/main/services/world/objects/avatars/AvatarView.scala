package services.world.objects

import io.circe.derivation.{ConfiguredDecoder}
import io.circe.generic.semiauto.{deriveEncoder}
import io.circe.{Decoder, Encoder}
import services.identity.objects.{AccountId}
import services.system.objects.JsonConventions.given
import services.system.objects.{JsonConventions}
import sttp.tapir.{Schema}

final case class AvatarView(
  accountId: AccountId,
  location: Location,
  facing: Facing,
  controller: Controller
)

object AvatarView:
  private final case class Wire(
    accountId: AccountId,
    scene: SceneId,
    tile: Tile,
    facing: Facing,
    controller: Controller
  )

  private def read(w: Wire): AvatarView =
    AvatarView(w.accountId, Location(w.scene, w.tile), w.facing, w.controller)
  private def write(v: AvatarView): Wire =
    Wire(v.accountId, v.location.scene, v.location.tile, v.facing, v.controller)

  given Encoder[AvatarView] = deriveEncoder[Wire].contramap(write)
  given Decoder[AvatarView] = JsonConventions.closedRecord(ConfiguredDecoder.derived[Wire]).map(read)
  given Schema[AvatarView] =
    Schema.derived[Wire].map(w => Some(read(w)))(write)
      .name(Schema.SName("AvatarView"))
