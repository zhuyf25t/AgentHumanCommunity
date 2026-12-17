package services.social.api

import cats.data.EitherT
import cats.effect.IO
import services.identity.objects.AccountId
import services.social.objects.Circle
import services.social.tables.CircleTable
import services.social.utils.CircleRules
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.{GetAvatarsMessage, GetVisibleTilesMessage, GetWorldInfoMessage, WorldRuntime}

/** 仅展示本场景内圆心可见的存续圈，等距时按编号排序。查询不授予成员资格。 */
final case class GetNearbyCirclesMessage(account: AccountId)
    (using world: WorldRuntime)
  extends NoRequestMessage[Either[CommandError, List[Circle]]]:
  override def plan(connection: Connection): IO[Either[CommandError, List[Circle]]] =
    (for
      _ <- EitherT(GetWorldInfoMessage().plan(connection))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      self <- EitherT.fromOption[IO](avatars.find(_.accountId == account),
        CommandError.Conflict(ConflictReason.NotInWorld): CommandError)
      here = self.location
      visible <- EitherT(GetVisibleTilesMessage(here).plan(connection))
      circles <- EitherT.liftF(CircleTable.inScene(connection, here.scene))
    yield circles.filter(c => CircleRules.open(snapshot, c.center) && visible.contains(c.center.tile))
      .sortBy(c => (CircleRules.distance(here.tile, c.center.tile), c.id.toString))).value
