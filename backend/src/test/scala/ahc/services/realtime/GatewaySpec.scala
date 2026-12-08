package ahc.services.realtime

import ahc.Load
import ahc.infrastructure.{AppConfig, MapLoader}
import ahc.services.identity.objects.{Actor, ActorKind}
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.realtime.objects.{ClientFrame, ServerFrame, TabRole}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.Queue
import cats.syntax.all.*
import doobie.Transactor
import fs2.Stream
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.http4s.server.websocket.WebSocketBuilder2
import org.http4s.websocket.WebSocketFrame

import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*

private[services] final case class WorldPageFixture(world: WorldApi, gateway: Gateway, builder: WebSocketBuilder2[IO]):
  def delegatedPage(account: AccountId): Resource[IO, Unit] =
    for
      _ <- gateway.session(account)
      previous <- Resource.eval(world.delegation(account))
      _ <- Resource.make(gateway.setDelegation(account, ActorKind.Agent))(_ => gateway.setDelegation(account, previous).void)
    yield ()

private[services] object WorldPageFixture:
  def resource(xa: Transactor[IO]): Resource[IO, WorldPageFixture] =
    for
      config <- Resource.eval(AppConfig.load)
      map <- Resource.eval(MapLoader.load(config.mapPath))
      world <- Resource.eval(WorldApi.live(map, xa))
      gateway <- Gateway.live(world, GatewayTiming.from(GameRules.default))
      builder <- Resource.eval(WebSocketBuilder2[IO])
    yield WorldPageFixture(world, gateway, builder)

class GatewaySpec extends CatsEffectSuite:
  private val alice = AccountId(new UUID(0L, 1L))
  private val bob = AccountId(new UUID(0L, 2L))
  private val spawn = Tile(61, 35)
  private val wall = Facing.N
  private val timing = GatewayTiming(80.millis, 5.seconds, 300.millis, 25.millis, 20.millis)

  private case class WorldState(
      online: Map[AccountId, SelfStatus] = Map.empty,
      enters: List[AccountId] = Nil,
      leaves: List[AccountId] = Nil,
      steps: List[AccountId] = Nil
  )

  private class TestWorld(val state: Ref[IO, WorldState]) extends WorldApi:
    export WorldApi.m0Placeholder.{repel, checkSocial}
    export WorldApi.m0Placeholder.{delegation, setDelegation, agentSeen, agentLastSeen}
    export WorldApi.m0Placeholder.{moveTo, advance, bodyMode, setBody, bodyNotices, bodyCircle, circleDestination, takeCorrection}
    def visible(from: Tile): Set[Tile] =
      (for x <- -10 to 10; y <- -10 to 10 if x*x + y*y <= 100 yield Tile(from.x + x, from.y + y)).toSet
    def info = WorldApi.m0Placeholder.info
    def selfStatus(id: AccountId) = state.get.map(_.online.get(id))
    def avatars = state.get.map(_.online.values.map(_.avatar).toList)
    def enter(id: AccountId) = state.modify { s =>
      val self = s.online.getOrElse(id, SelfStatus(AvatarView(id, spawn, Facing.S, Controller.Human), GameRules.default.mpMax, None, None))
      (s.copy(online = s.online.updated(id, self), enters = id :: s.enters), self)
    }
    def leave(id: AccountId) = state.update(s => s.copy(online = s.online - id, leaves = id :: s.leaves))
    def walk(id: AccountId, dir: Facing, seq: Option[Long]): IO[Either[CommandError, WalkResult]] = state.modify { s =>
      val seen = s.copy(steps = id :: s.steps)
      s.online.get(id) match
        case None => (seen, Left(CommandError.Conflict("notInWorld")))
        case Some(self) if dir == wall => (seen, Right(WalkResult.Corrected(Rewind(self.avatar.tile, seq))))
        case Some(self) =>
          val next = self.copy(avatar = self.avatar.copy(tile = self.avatar.tile.next(dir), facing = dir))
          (seen.copy(online = s.online.updated(id, next)), Right(WalkResult.Accepted(next)))
    }
    def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] =
      IO.raiseError(new IllegalStateException("Gateway must not call teleport"))
    def spend(account: AccountId, cost: ahc.shared.SharedTypes.Mp): IO[Either[CommandError, SelfStatus]] =
      IO.raiseError(new IllegalStateException("Gateway must not call spend"))
    def snapshotAll: IO[Unit] = IO.unit

  private case class Fixture(gw: Gateway, world: TestWorld, clock: Ref[IO, Timestamp]):
    def advance(duration: FiniteDuration): IO[Unit] =
      clock.update(t => Timestamp.fromInstant(t.instant.plusMillis(duration.toMillis)))

  private def fixture(t: GatewayTiming = timing, realClock: Boolean = false): Resource[IO, Fixture] =
    for
      clock <- Resource.eval(Ref.of[IO, Timestamp](Timestamp.fromInstant(Instant.EPOCH)))
      state <- Resource.eval(Ref.of[IO, WorldState](WorldState()))
      world = new TestWorld(state)
      gw <- Gateway.live(world, t, if realClock then Timestamp.now else clock.get)
    yield Fixture(gw, world, clock)

  private case class Socket(in: Queue[IO, WebSocketFrame], out: Queue[IO, WebSocketFrame]):
    def send(frame: ClientFrame): IO[Unit] = in.offer(WebSocketFrame.Text(frame.asJson.noSpaces))

    private def receive[A](select: PartialFunction[WebSocketFrame, A]): IO[A] =
      Stream.repeatEval(out.take).collect(select).take(1).compile.lastOrError.timeout(5.seconds)

    def next: IO[ServerFrame] = receive {
      case text: WebSocketFrame.Text => decode[ServerFrame](text.str).fold(e => fail(e.getMessage), identity)
      case close: WebSocketFrame.Close => fail(s"unexpected WebSocket close ${close.closeCode}")
    }

    def until[A](select: PartialFunction[ServerFrame, A]): IO[A] =
      Stream.repeatEval(next).collect(select).take(1).compile.lastOrError.timeout(5.seconds)

    def closed: IO[Int] = receive { case c: WebSocketFrame.Close => c.closeCode }

    def welcome: IO[ServerFrame.Welcome] = next.map {
      case w: ServerFrame.Welcome => w
      case other => fail(s"expected Welcome first, got $other")
    }

    def status: IO[SelfStatus] = until { case ServerFrame.Status(self, _) => self }

    def roster(id: AccountId): IO[List[AvatarView]] =
      until { case ServerFrame.Roster(avatars) if avatars.exists(_.accountId == id) => avatars }

  // Both directions stay open throughout use. Closing one test socket releases only that session.
  private def socket(gw: Gateway, id: AccountId, autoPong: Boolean = false): Resource[IO, Socket] =
    for
      session <- gw.session(id)
      (send, receive) = session
      in <- Resource.eval(Queue.unbounded[IO, WebSocketFrame])
      out <- Resource.eval(Queue.unbounded[IO, WebSocketFrame])
      _ <- Resource.make(Stream.fromQueueUnterminated(in).through(receive).compile.drain.start)(_.cancel)
      _ <- Resource.make(send.evalMap {
        case p: WebSocketFrame.Ping if autoPong => in.offer(WebSocketFrame.Pong(p.data)) *> out.offer(p)
        case other => out.offer(other)
      }.compile.drain.start)(_.cancel)
    yield Socket(in, out)

  test("G1 first session sends Welcome(Pilot) then Status and enters the world once") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        for
          w <- a.welcome
          second <- a.next
          info <- f.world.info
          state <- f.world.state.get
        yield
          assertEquals(w.role, TabRole.Pilot)
          assertEquals(w.info, info)
          assertEquals(w.gate.presence.worldPages, 1)
          assertEquals(second, ServerFrame.Status(state.online(alice)))
          assertEquals(state.enters, List(alice))
      }
    }
  }

  test("G2 second session is Occupied and both tabs receive the two-page gate") {
    fixture().use { f =>
      (socket(f.gw, alice), socket(f.gw, alice)).tupled.use { (a, b) =>
        def pages(s: Socket) = s.until { case ServerFrame.GateChanged(g) if g.presence.worldPages == 2 => g }
        for
          w <- b.welcome
          ga <- pages(a)
          gb <- pages(b)
        yield
          assertEquals(w.role, TabRole.Occupied)
          assertEquals(ga, gb)
          assertEquals(gb.presence.browserGraceUntil, None)
      }
    }
  }

  test("G3 takeover notifies both tabs of their exchanged roles") {
    fixture().use { f =>
      (socket(f.gw, alice), socket(f.gw, alice)).tupled.use { (a, b) =>
        for
          _ <- b.send(ClientFrame.TakeOver)
          first <- a.until { case ServerFrame.RoleChanged(role) => role }
          second <- b.until { case ServerFrame.RoleChanged(role) => role }
        yield
          assertEquals(first, TabRole.Occupied)
          assertEquals(second, TabRole.Pilot)
      }
    }
  }

  test("G4 Occupied step is ignored before the next processed takeover") {
    fixture().use { f =>
      (socket(f.gw, alice), socket(f.gw, alice)).tupled.use { (_, b) =>
        for
          _ <- b.status // Drain initial Status; TakeOver delimits the observation without a sleep.
          _ <- b.send(ClientFrame.Walk(wall))
          _ <- b.send(ClientFrame.TakeOver)
          seen <- Stream.repeatEval(b.next).takeThrough(_ != ServerFrame.RoleChanged(TabRole.Pilot))
            .compile.toList.timeout(5.seconds)
          state <- f.world.state.get
        yield
          assertEquals(state.steps, Nil)
          assert(!seen.exists {
            case _: ServerFrame.Status | _: ServerFrame.Correction => true
            case _ => false
          })
      }
    }
  }

  test("G5 Pilot accepted and blocked steps receive Status and Correction") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        val road = spawn.next(Facing.E)
        for
          _ <- a.status
          _ <- a.send(ClientFrame.Walk(Facing.E))
          after <- a.status
          _ <- a.send(ClientFrame.Walk(wall))
          correction <- a.until { case ServerFrame.Correction(pos, _) => pos }
        yield
          assertEquals(after.avatar.tile, road)
          assertEquals(correction, road)
      }
    }
  }

  test("G5b Walk seq comes back as the Status ack and the Correction seq (066)") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        for
          _ <- a.status
          _ <- a.send(ClientFrame.Walk(Facing.E, Some(7L)))
          ack <- a.until { case ServerFrame.Status(_, Some(seq)) => seq }
          _ <- a.send(ClientFrame.Walk(wall, Some(8L)))
          rejected <- a.until { case ServerFrame.Correction(_, seq) => seq }
        yield
          assertEquals(ack, 7L)
          assertEquals(rejected, Some(8L))
      }
    }
  }

  test("G6 reconnecting within grace clears the deadline without leaving the world") {
    fixture().use { f =>
      for
        _ <- socket(f.gw, alice).use(_.status)
        offline <- f.gw.gate(alice)
        _ <- f.advance(200.millis)
        present <- f.world.avatars
        _ <- socket(f.gw, alice).use { a =>
          for
            w <- a.welcome
            gate <- f.gw.gate(alice)
            state <- f.world.state.get
          yield
            assertEquals(w.role, TabRole.Pilot)
            assertEquals(gate.presence.browserGraceUntil, None)
            assertEquals(gate.presence.worldPages, 1)
            assertEquals(state.leaves, Nil)
        }
      yield
        assertEquals(offline.presence.worldPages, 0)
        assert(offline.presence.browserGraceUntil.nonEmpty)
        assertEquals(present.map(_.accountId), List(alice))
    }
  }

  test("G7 grace expiry calls leave once and the observing client receives Gone") {
    fixture().use { f =>
      socket(f.gw, bob).use { b =>
        for
          _ <- socket(f.gw, alice).use(_ => b.roster(alice))
          _ <- f.advance(400.millis)
          gone <- b.until { case ServerFrame.Gone(id) => id }
          _ <- b.until { case ServerFrame.Roster(Nil) => () }
          state <- f.world.state.get
        yield
          assertEquals(gone, alice)
          assertEquals(state.leaves, List(alice))
          assertEquals(state.online.keySet, Set(bob))
      }
    }
  }

  test("G8 nearby players each see only the other human in their roster") {
    fixture().use { f =>
      (socket(f.gw, alice), socket(f.gw, bob)).tupled.use { (a, b) =>
        for
          forA <- a.roster(bob)
          forB <- b.roster(alice)
        yield
          assertEquals(forA, List(AvatarView(bob, spawn, Facing.S, Controller.Human)))
          assertEquals(forB, List(AvatarView(alice, spawn, Facing.S, Controller.Human)))
      }
    }
  }

  test("G9 fifteen text frames are accepted in one second and the sixteenth closes with 1008") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        for
          _ <- a.status
          _ <- a.send(ClientFrame.Walk(Facing.E)).replicateA_(15)
          _ <- a.status.replicateA_(15)
          _ <- a.send(ClientFrame.Walk(Facing.E))
          code <- a.closed
          state <- f.world.state.get
        yield
          assertEquals(code, 1008)
          assertEquals(state.steps.length, 15)
      }
    }
  }

  test("G10 server Ping keeps a Pong responder online while the silent peer times out") {
    val short = timing.copy(ping = 50.millis, timeout = 900.millis, grace = 2.seconds)
    fixture(short, realClock = true).use { f =>
      socket(f.gw, bob, autoPong = true).use { b =>
        for
          _ <- socket(f.gw, alice).use { a =>
            for
              _ <- a.status
              _ <- a.closed
            yield ()
          }
          offline <- f.gw.gate(alice)
          _ <- IO.sleep(200.millis)
          _ <- b.send(ClientFrame.Walk(Facing.E))
          // Bob's original Status was queued before this movement. Use a distinct position.
          _ <- b.send(ClientFrame.Walk(Facing.E))
          moved <- b.until { case ServerFrame.Status(s, _) if s.avatar.tile == spawn.next(Facing.E) => s }
          online <- f.gw.gate(bob)
        yield
          assertEquals(moved.avatar.accountId, bob)
          assertEquals(offline.presence.worldPages, 0)
          assert(offline.presence.browserGraceUntil.nonEmpty)
          assertEquals(online.presence.worldPages, 1)
      }
    }
  }

  test("G11 undecodable client text closes with 1003") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        for
          _ <- a.in.offer(WebSocketFrame.Text("{}"))
          code <- a.closed
        yield assertEquals(code, 1003)
      }
    }
  }

  test("C3 a blocked enter lets another pilot connect, acknowledge ten steps and receive periodic rosters") {
    for
      waiting <- Deferred[IO, Unit]
      release <- Deferred[IO, Unit]
      state <- Ref.of[IO, WorldState](WorldState())
      world = new TestWorld(state):
        override def enter(id: AccountId): IO[SelfStatus] =
          (waiting.complete(()).void *> release.get).whenA(id == alice) *> super.enter(id)
      _ <- Gateway.live(world, timing, IO.pure(Timestamp.fromInstant(Instant.EPOCH))).use { gw =>
        val slow = gw.session(alice).use(_ => IO.unit)
        val independent = waiting.get *> socket(gw, bob).use { b =>
          for
            welcome <- b.welcome
            initial <- b.status
            _ <- (1 to 10).toList.traverse_ { n =>
              val to = Tile(spawn.x + n, spawn.y)
              b.send(ClientFrame.Walk(Facing.E)) *> b.status.map(s => assertEquals(s.avatar.tile, to))
            }
            rosters <- b.until { case ServerFrame.Roster(nearby) => nearby }.replicateA(2)
            beforeRelease <- state.get
          yield
            assertEquals(welcome.role, TabRole.Pilot)
            assertEquals(initial.avatar.accountId, bob)
            assert(rosters.forall(_.isEmpty))
            assertEquals(beforeRelease.online.keySet, Set(bob))
            assertEquals(beforeRelease.steps, List.fill(10)(bob))
        }
        val check = (slow, independent.guarantee(release.complete(()).void)).parTupled.void
        // Unblock the slow acquire even if a regression makes Bob wait inside an uncancelable acquire.
        val deadline = IO.sleep(4.seconds) *> release.complete(()) *>
          IO.raiseError[Unit](new AssertionError("Bob made no progress while Alice was entering"))
        IO.race(check, deadline).void
      }
    yield ()
  }

  test("C4 at the exact grace deadline a reconnect waits for the in-flight leave, 50 times") {
    val epoch = Timestamp.fromInstant(Instant.EPOCH)
    val testTiming = timing.copy(sweep = 5.millis)
    (1 to 50).toList.traverse_ { trial =>
      for
        clock <- Ref.of[IO, Timestamp](epoch)
        state <- Ref.of[IO, WorldState](WorldState())
        events <- Ref.of[IO, Vector[String]](Vector.empty)
        leaving <- Deferred[IO, Unit]
        finishLeave <- Deferred[IO, Unit]
        left <- Deferred[IO, Unit]
        reconnecting <- Deferred[IO, Unit]
        world = new TestWorld(state):
          override def enter(id: AccountId): IO[SelfStatus] =
            super.enter(id) <* events.update(_ :+ "enter")
          override def leave(id: AccountId): IO[Unit] =
            leaving.complete(()) *> finishLeave.get *> super.leave(id) *>
              events.update(_ :+ "leave") *> left.complete(()).void
        _ <- Gateway.live(world, testTiming, clock.get).use { gw =>
          for
            _ <- gw.session(alice).use(_ => IO.unit)
            offline <- gw.gate(alice)
            until = offline.presence.browserGraceUntil.getOrElse(fail("missing grace deadline"))
            _ <- clock.set(until)
            _ <- leaving.get.timeout(3.seconds)
            reconnect = reconnecting.complete(()) *> socket(gw, alice).use { a =>
              for
                w <- a.welcome
                status <- a.status
                _ <- left.get
                trace <- events.get
                online <- world.selfStatus(alice)
                gate <- gw.gate(alice)
              yield
                assertEquals(trace, Vector("enter", "leave", "enter"), s"completion order in trial $trial")
                assertEquals(w.role, TabRole.Pilot)
                assertEquals(online, Some(status))
                assertEquals(gate.presence.worldPages, 1)
                assertEquals(gate.presence.browserGraceUntil, None)
            }
            // Keep the clock exactly on the deadline for both operations.
            _ <- (reconnect, reconnecting.get *> IO.cede *> finishLeave.complete(())).parTupled
          yield ()
        }.guarantee(finishLeave.complete(()).void)
      yield ()
    }
  }

  test("C5/C6 fifty concurrent pilots complete twenty steps each in five seconds with snapshots, then leave".tag(Load)) {
    val accounts = (1 to 50).toList.map(n => AccountId(new UUID(0L, n.toLong)))
    val quiet = timing.copy(ping = 30.seconds, timeout = 1.minute, roster = 5.seconds)
    def target(step: Int): Tile = Tile(spawn.x + step, spawn.y)
    for
      clock <- Ref.of[IO, Timestamp](Timestamp.fromInstant(Instant.EPOCH))
      state <- Ref.of[IO, WorldState](WorldState())
      snapshot <- Deferred[IO, Map[AccountId, Tile]]
      world = new TestWorld(state):
        override def snapshotAll: IO[Unit] = this.state.get.flatMap { current =>
          val positions = current.online.view.mapValues(_.avatar.tile).toMap
          snapshot.complete(positions).void.whenA(current.steps.nonEmpty && positions.size == accounts.size)
        }
      _ <- Gateway.live(world, quiet, clock.get).use { gw =>
        val load = accounts.parTraverse(id => socket(gw, id)).use { sockets =>
          def move(steps: Range.Inclusive): IO[Unit] = sockets.zipWithIndex.parTraverse_ { (s, index) =>
            steps.toList.traverse_ { n =>
              val pos = target(n)
              s.send(ClientFrame.Walk(Facing.E)) *> s.status.map { self =>
                assertEquals(self.avatar.accountId, accounts(index))
                assertEquals(self.avatar.tile, pos)
              }
            }
          }
          for
            _ <- sockets.parTraverse_(s => s.welcome *> s.status)
            _ <- move(1 to 10)
            midway <- snapshot.get
            // Split the twenty frames across two protocol rate-limit windows.
            _ <- clock.update(_.plusSeconds(1))
            _ <- move(11 to 20)
            finalState <- state.get
          yield
            assertEquals(midway.keySet, accounts.toSet)
            assert(midway.values.exists(_ != spawn))
            assertEquals(finalState.steps.groupMapReduce(identity)(_ => 1)(_ + _), accounts.map(_ -> 20).toMap)
            accounts.zipWithIndex.foreach { (id, index) =>
              assertEquals(finalState.online(id).avatar.tile, target(20))
            }
        }
        val snapshots = Stream.awakeEvery[IO](10.millis).evalMap(_ => world.snapshotAll).compile.drain
        for
          _ <- Resource.make(snapshots.start)(_.cancel).use(_ => load.timeout(5.seconds))
          _ <- clock.update(t => Timestamp.fromInstant(t.instant.plusMillis(quiet.grace.toMillis)))
          departed <- Stream.repeatEval(state.get).metered(5.millis).filter(_.online.isEmpty)
            .take(1).compile.lastOrError.timeout(5.seconds)
          // World.leave completes just before the gateway removes its grace deadline.
          _ <- Stream.repeatEval(accounts.parTraverse(gw.gate)).metered(5.millis)
            .filter(_.forall(g => g.presence.worldPages == 0 && g.presence.browserGraceUntil.isEmpty))
            .take(1).compile.lastOrError.timeout(5.seconds)
        yield assertEquals(departed.leaves.groupMapReduce(identity)(_ => 1)(_ + _), accounts.map(_ -> 1).toMap)
      }
    yield ()
  }
