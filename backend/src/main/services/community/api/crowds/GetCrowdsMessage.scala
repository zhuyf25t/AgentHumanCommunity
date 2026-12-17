package services.community.api

import cats.data.EitherT
import cats.effect.IO
import services.community.objects.CrowdMap
import services.community.tables.MapInvisibleTable
import services.community.utils.CrowdCells
import services.identity.objects.AccountId
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.{GetAvatarsMessage, GetWorldInfoMessage, WorldRuntime}

/** The viewer's live location determines the only scene eligible for aggregation. */
final case class GetCrowdsMessage(account: AccountId)(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, CrowdMap]]:
  override def plan(connection: Connection): IO[Either[CommandError, CrowdMap]] =
    (for
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      info <- EitherT(GetWorldInfoMessage().plan(connection))
      viewer <- EitherT.fromOption[IO](avatars.find(_.accountId == account),
        CommandError.Conflict(ConflictReason.NotInWorld))
      map <- EitherT.fromOption[IO](info.maps.find(_.scene == viewer.location.scene),
        CommandError.Conflict(ConflictReason.StaleWorld))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      _ <- EitherT.cond[IO](snapshot.status.get(map.zoneId).exists(_.isOpen), (),
        CommandError.Conflict(ConflictReason.NotInWorld))
      hidden <- EitherT.liftF(MapInvisibleTable.all(connection))
    yield CrowdMap(map.scene, CrowdCells.visible(avatars, map, hidden), hidden.contains(account))).value
