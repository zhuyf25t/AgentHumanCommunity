package services.community

import cats.effect.{IO, Resource}
import io.circe.Json
import io.circe.syntax.*
import scala.concurrent.duration.*
import services.community.api.{GetCommunityInfoMessage, GetCrowdsMessage, SetVisibilityMessage}
import services.community.objects.Visibility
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

  test("人群图隐身只影响同场景聚合，不改变实际占位与视野") {
    val session = for
      root <- CampusFixtures.withDoors
      database <- TestDatabase.initialized
      start = WorldFixture.start(root, database, GameRules.default)
      issued <- Resource.eval(start.use { original =>
        for
          user <- original.register("crowd_neighbor")
          _ <- assertIO(original.tx.run(SetVisibilityMessage(user.actor.account.id, true)), Right(Visibility(true)))
        yield user
      })
      // Rebuild the world and the gateway while keeping only the committed database and asset root.
      fixture <- start
      viewer <- fixture.pilot("crowd_viewer")
      lease <- fixture.open(issued)
      neighbor = (issued.actor, lease)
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
        info <- tx.live(GetCommunityInfoMessage()(using fixture.config.copy(inviteRequired = true))).map(success(_))
        _ = assertEquals(info.asJson, Json.obj("inviteRequired" -> Json.True))
        _ <- assertIO(tx.run(GetCrowdsMessage(observer)), Left(CommandError.Conflict(ConflictReason.NotInWorld)))
        _ <- enter(viewer, "auditorium")
        _ <- enter(neighbor, "auditorium")
        _ <- enter(visitor, "jinchunyuan")
        _ <- WorldTestPlacement.cluster(fixture.world, List(observer, nearby))
        restored <- tx.run(GetCrowdsMessage(nearby)).map(success(_))
        _ = assert(restored.invisible)
        _ = assertEquals(restored.crowds.map(_.count).sum, 1)
        _ <- assertIO(tx.run(SetVisibilityMessage(nearby, false)), Right(Visibility(false)))
        before <- tx.run(GetCrowdsMessage(observer)).map(success(_))
        _ = assertEquals(before.crowds.map(_.count).sum, 2)
        other <- tx.run(GetCrowdsMessage(visitor._1.account.id)).map(success(_))
        _ = assertNotEquals(before.scene, other.scene)
        _ = assertEquals(other.crowds.map(_.count).sum, 1)
        avatars <- tx.live(GetAvatarsMessage()).map(success(_))
        sight <- tx.run(GetWorldSightMessage(observer)).map(success(_))
        _ = assertEquals(sight.nearby.map(_.accountId), List(nearby))
        _ <- assertIO(tx.run(SetVisibilityMessage(nearby, true)), Right(Visibility(true)))
        after <- tx.run(GetCrowdsMessage(observer)).map(success(_))
        _ = assertEquals(after.crowds.map(_.count).sum, 1)
        _ = assert(!after.invisible)
        self <- tx.run(GetCrowdsMessage(nearby)).map(success(_))
        _ = assert(self.invisible)
        _ = assertEquals(self.crowds, after.crowds)
        _ <- assertIO(tx.live(GetAvatarsMessage()), Right(avatars))
        current <- tx.run(GetWorldSightMessage(observer)).map(success(_))
        _ = assertEquals(current.nearby, sight.nearby)
        _ <- assertIO(tx.run(SetVisibilityMessage(nearby, false)), Right(Visibility(false)))
        _ <- assertIO(tx.run(GetCrowdsMessage(observer)), Right(before))
      yield ()
    }
  }
