package services.community.api

import cats.data.EitherT
import cats.effect.IO
import services.community.objects.CrowdMap
import services.community.utils.CrowdCells
import services.identity.objects.AccountId
import services.system.api.{Connection, NoRequestMessage}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.{GetAvatarsMessage, WorldRuntime}

/** The viewer's live location determines the only scene eligible for aggregation. */
final case class GetCrowdsMessage(account: AccountId)(using world: WorldRuntime)
    extends NoRequestMessage[Either[CommandError, CrowdMap]]:
  override def plan(connection: Connection): IO[Either[CommandError, CrowdMap]] =
    (for
      avatars <- EitherT(GetAvatarsMessage().plan(connection))
      viewer <- EitherT.fromOption[IO](avatars.find(_.accountId == account),
        CommandError.Conflict(ConflictReason.NotInWorld))
      snapshot <- EitherT.liftF(world.pinArt(connection))
      map <- EitherT.fromOption[IO](snapshot.campus.scenes.get(viewer.location.scene).map(_.meta),
        CommandError.Conflict(ConflictReason.StaleWorld))
      _ <- EitherT.cond[IO](snapshot.status.get(map.zoneId).exists(_.isOpen), (),
        CommandError.Conflict(ConflictReason.NotInWorld))
    yield CrowdMap(map.scene, CrowdCells.others(avatars, map, account))).value
