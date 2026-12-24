package services.system

import cats.effect.{Deferred, IO, Ref}
import cats.syntax.all.*
import scala.concurrent.duration.*
import services.identity.objects.AccountId
import services.realtime.api.RealtimeRuntime
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ForbiddenReason}
import services.world.WorldFixture
import services.world.api.*
import services.world.objects.*
import services.world.tables.AvatarTable

/** Exercise real leases, doors, costs, routes and projected avatars. No world ticks
  * are running in this fixture, so a movement plan remains pending until settled.
  */
final class SpatialTransactionSpec extends munit.CatsEffectSuite:
  override def munitIOTimeout: Duration = 180.seconds

  private final case class ReadState(
    record: Option[AvatarRecord], presence: Presence, status: Option[SelfStatus]
  )
  private final case class Snapshot(states: Map[AccountId, ReadState], projected: List[AvatarView])

  private final case class Observe(accounts: List[AccountId])(using WorldRuntime)
      extends APIMessage[Either[CommandError, Snapshot]]:
    def plan(connection: Connection): IO[Either[CommandError, Snapshot]] =
      for
        states <- accounts.traverse { id =>
          for
            status <- GetSelfStatusMessage(id).plan(connection).map(accepted)
            presence <- GetWorldPresenceMessage(id, 0, None).plan(connection).map(accepted)
            record <- AvatarTable.find(connection, id)
          yield id -> ReadState(record, presence, status)
        }
        projected <- GetAvatarsMessage().plan(connection).map(accepted)
      yield Right(Snapshot(states.toMap, projected))

  private def accepted[A](result: Either[CommandError, A]): A =
    result.fold(error => fail(s"Expected successful action, got $error"), identity)

  private enum Exit:
    case Refuse, Raise, Cancel

  private val refused = CommandError.Forbidden(ForbiddenReason.Pilot)
  private val injected = new RuntimeException("Abort staged world change")

  private final case class Staged[A](
      action: APIMessage[Either[CommandError, A]], mode: Exit,
      ready: Deferred[IO, Either[Throwable, Unit]], finish: Deferred[IO, Unit],
      delivered: Ref[IO, Int]
  ) extends APIMessage[Either[CommandError, Unit]]:
    def plan(connection: Connection): IO[Either[CommandError, Unit]] =
      (action.plan(connection).map(accepted).void *>
        connection.afterCommit(delivered.update(_ + 1))).attempt.flatMap { outcome =>
        ready.complete(outcome) *> IO.fromEither(outcome) *> finish.get *>
          (mode match
            case Exit.Refuse => IO.pure(Left(refused))
            case Exit.Raise => IO.raiseError(injected)
            case Exit.Cancel => IO.never)
      }

  private def applyOrAbort[A](
    op: APIMessage[Either[CommandError, A]], accounts: List[AccountId]
  )(using tx: Transactions, world: WorldRuntime): IO[Snapshot] =
    def read: IO[Snapshot] = tx.run(Observe(accounts)).map(accepted)
    for
      before <- read
      delivered <- Ref.of[IO, Int](0)
      _ <- Exit.values.toList.traverse_ { mode =>
        for
          ready <- Deferred[IO, Either[Throwable, Unit]]
          finish <- Deferred[IO, Unit]
          task = Staged(op, mode, ready, finish, delivered)
          _ <- tx.run(task).attempt.background.use { end =>
            for
              _ <- ready.get.flatMap(IO.fromEither).timeout(20.seconds)
              concurrent <- read.timeout(20.seconds)
              _ = assertEquals(concurrent, before)
              _ <- if mode == Exit.Cancel then IO.unit else
                finish.complete(()) *> end.flatMap(_.embedNever).map { result =>
                  if mode == Exit.Refuse then assertEquals(result, Right(Left(refused)))
                  else assert(result.left.exists(_ eq injected))
                }
            yield ()
          }
          rolledBack <- read
          _ = assertEquals(rolledBack, before)
          count <- delivered.get
          notice <- world.notices.tryTake
        yield
          assertEquals(count, 0)
          assertEquals(notice, None)
      }
      _ <- tx.run(op).map(accepted)
      after <- read
    yield
      assertNotEquals(after, before)
      assertEquals(after.projected.map(a => a.accountId -> a).toMap,
        after.states.flatMap((id, state) => state.status.map(status => id -> status.avatar)))
      after

  test("进区、传送、驱赶、过门、点选寻路和退区共用提交决定") {
    val rules = GameRules.default.copy(
      mpRegenPerSec = 0.0, hpRegenPerMin = Hp.zero, connectionTimeoutSec = 360, agentTimeoutSec = 360)
    val zone = ZoneId.parse("auditorium").fold(e => fail(e), identity)
    WorldFixture.resource(rules).use { fixture =>
      given Transactions = fixture.tx
      given WorldRuntime = fixture.world
      given RealtimeRuntime = fixture.realtime

      (fixture.pilot("tx_pilot"), fixture.pilot("tx_neighbor")).tupled.use {
        case ((human, lease), (neighbor, otherLease)) =>
          val tx = fixture.tx
          val id = human.account.id
          val target = neighbor.account.id
          val accounts = List(id, target)
          def revision(of: AccountId): IO[AvatarRevision] =
            tx.run(GetWorldPresenceMessage(of, 0, None)).map(accepted(_).revision)

          for
            start <- revision(id)
            _ <- revision(target)
            entered <- applyOrAbort(EnterWorldMessage(human, EnterWorldRequest(zone, start), Some(lease)), accounts)
            inside = entered.states(id).presence.revision
            _ = assert(entered.states(id).status.nonEmpty)

            // Position the player before the second avatar enters, so random spawn
            // never claims the intended doorway or changes the teleport expectation.
            moved <- applyOrAbort(TeleportMessage(human, inside, Tile(50, 44), lease), accounts)
            _ = assertEquals(moved.states(id).status.map(_.avatar.location.tile), Some(Tile(50, 44)))
            _ = assertNotEquals(moved.states(id).status.map(_.mp), entered.states(id).status.map(_.mp))

            origin <- revision(target)
            _ <- tx.run(EnterWorldMessage(neighbor, EnterWorldRequest(zone, origin), Some(otherLease))).map(accepted)
            seated <- revision(target)
            _ <- tx.run(TeleportMessage(neighbor, seated, Tile(50, 45), otherLease)).map(accepted)
            _ <- tx.run(MarkAgentSeenMessage(target)).map(accepted)
            current <- revision(target)
            _ <- tx.run(SetDelegationMessage(neighbor, DelegationRequest(ControlChoice.Agent, current))).map(accepted)
            revisionAtDoor <- revision(id)
            hit <- applyOrAbort(RepelMessage(human, revisionAtDoor, target, lease), accounts)
            notice <- fixture.world.notices.tryTake
            _ = assert(notice.exists {
              case WorldNotice.Hit(victim, by, _, _, visibleTo, _) =>
                victim == target && by == id && visibleTo.contains(id) && visibleTo.contains(target)
              case _ => false
            })
            _ = assertNotEquals(hit.states(id).status.map(_.mp), moved.states(id).status.map(_.mp))

            door = UsePortalRequest(hit.states(id).presence.revision, Tile(50, 43))
            hall <- applyOrAbort(UsePortalMessage(human, door, Some(lease)), accounts)
            _ = assertNotEquals(hall.states(id).presence.scene, hit.states(id).presence.scene)
            point <- IO.fromOption(hall.states(id).status.map(_.avatar.location.tile))(
              new IllegalStateException("Missing portal arrival"))
            adjacent = List(Tile(point.x + 1, point.y), Tile(point.x - 1, point.y),
              Tile(point.x, point.y - 1), Tile(point.x, point.y + 1)).find(p =>
                p.x >= 0 && p.y >= 0 && p.x < 11 && p.y < 11 &&
                  !Set(Tile(5, 9), Tile(6, 8), Tile(1, 1)).contains(p)).getOrElse(fail("No adjacent hall tile"))
            walk <- applyOrAbort(MoveToMessage(human, hall.states(id).presence.revision, adjacent, lease), accounts)
            _ = assert(walk.states(id).status.exists(_.route.nonEmpty))

            exit = LeaveWorldRequest(walk.states(id).presence.revision)
            atlas <- applyOrAbort(LeaveWorldMessage(human, exit, Some(lease)), accounts)
          yield
            assertEquals(atlas.states(id).presence.scene, None)
            assertEquals(atlas.states(id).status, None)
            assert(atlas.states(target).status.nonEmpty)
      }
    }
  }
