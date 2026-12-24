package services.community

import cats.effect.IO
import scala.concurrent.duration.*
import services.community.api.GetCrowdsMessage
import services.identity.objects.Actor
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.PilotLeaseId
import services.system.TestDatabase
import services.system.objects.{CommandError, ConflictReason}
import services.world.{CampusFixtures, WorldFixture, WorldTestPlacement}
import services.world.api.{EnterWorldMessage, GetAtlasMessage, GetAvatarsMessage, GetWorldSightMessage, WorldRuntime}
import services.world.objects.{EnterWorldRequest, GameRules, ZoneId}

final class CommunityWorldSpec extends munit.CatsEffectSuite:
  override val munitIOTimeout: Duration = 2.minutes

  private def success[E, A](result: Either[E, A]): A =
    result.fold(error => fail(error.toString), identity)

  test("人群图只计算同场景其他玩家，不改变占位与视野") {
    val session = for
      root <- CampusFixtures.withDoors
      database <- TestDatabase.initialized
      fixture <- WorldFixture.start(root, database, GameRules.default)
      viewer <- fixture.pilot("crowd_viewer")
      neighbor <- fixture.pilot("crowd_neighbor")
      visitor <- fixture.pilot("crowd_visitor")
    yield (fixture, viewer, neighbor, visitor)
    session.use { (fixture, viewer, neighbor, visitor) =>
      val tx = fixture.tx
      given WorldRuntime = fixture.world
      given RealtimeRuntime = fixture.realtime
      val observer = viewer._1.account.id
      val nearby = neighbor._1.account.id

      def enter(player: (Actor, PilotLeaseId), destination: String): IO[Unit] =
        val (actor, lease) = player
        for
          atlas <- tx.run(GetAtlasMessage(actor)).map(success(_))
          request = EnterWorldRequest(success(ZoneId.parse(destination)), atlas.revision)
          _ <- tx.run(EnterWorldMessage(actor, request, Some(lease))).map(success(_))
        yield ()

      for
        _ <- assertIO(tx.run(GetCrowdsMessage(observer)), Left(CommandError.Conflict(ConflictReason.NotInWorld)))
        _ <- enter(viewer, "auditorium")
        _ <- enter(neighbor, "auditorium")
        _ <- enter(visitor, "jinchunyuan")
        _ <- WorldTestPlacement.cluster(fixture.world, List(observer, nearby))
        avatars <- tx.live(GetAvatarsMessage()).map(success(_))
        peer <- tx.run(GetCrowdsMessage(nearby)).map(success(_))
        _ = assertEquals(peer.crowds.map(_.count).sum, 1)
        before <- tx.run(GetCrowdsMessage(observer)).map(success(_))
        _ = assertEquals(before.crowds.map(_.count).sum, 1)
        other <- tx.run(GetCrowdsMessage(visitor._1.account.id)).map(success(_))
        _ = assertNotEquals(before.scene, other.scene)
        _ = assertEquals(other.crowds.map(_.count).sum, 0)
        sight <- tx.run(GetWorldSightMessage(observer)).map(success(_))
        _ = assertEquals(sight.nearby.map(_.accountId), List(nearby))
        _ <- assertIO(tx.live(GetAvatarsMessage()), Right(avatars))
        _ <- assertIO(tx.run(GetCrowdsMessage(observer)), Right(before))
      yield ()
    }
  }
