package ahc.services.realtime

import ahc.services.identity.objects.Actor
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.api.{Gateway, GatewayTiming}
import ahc.services.realtime.objects.{ClientFrame, ServerFrame, TabRole}
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.CommandError
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{IO, Ref, Resource}
import cats.effect.std.Queue
import cats.syntax.all.*
import fs2.Stream
import io.circe.parser.decode
import io.circe.syntax.*
import munit.CatsEffectSuite
import org.http4s.websocket.WebSocketFrame

import java.time.Instant
import java.util.UUID
import scala.concurrent.duration.*

class GatewaySpec extends CatsEffectSuite:
  private val alice = AccountId(new UUID(0L, 1L))
  private val bob = AccountId(new UUID(0L, 2L))
  private val spawn = Tile(61, 35).center
  private val wall = Tile(50, 37).center
  private val timing = GatewayTiming(80.millis, 5.seconds, 300.millis, 25.millis, 20.millis)

  private case class WorldState(
      online: Map[AccountId, SelfStatus] = Map.empty,
      enters: List[AccountId] = Nil,
      leaves: List[AccountId] = Nil,
      steps: List[AccountId] = Nil
  )

  private class TestWorld(val state: Ref[IO, WorldState]) extends WorldApi:
    def info = WorldApi.m0Placeholder.info
    def selfStatus(id: AccountId) = state.get.map(_.online.get(id))
    def avatars = state.get.map(_.online.values.map(_.avatar).toList)
    def enter(id: AccountId) = state.modify { s =>
      val self = s.online.getOrElse(id, SelfStatus(AvatarView(id, spawn, Controller.Human), GameRules.default.mpMax, None))
      (s.copy(online = s.online.updated(id, self), enters = id :: s.enters), self)
    }
    def leave(id: AccountId) = state.update(s => s.copy(online = s.online - id, leaves = id :: s.leaves))
    def step(id: AccountId, to: Pos): IO[Either[CommandError, StepResult]] = state.modify { s =>
      val seen = s.copy(steps = id :: s.steps)
      s.online.get(id) match
        case None => (seen, Left(CommandError.Conflict("notInWorld")))
        case Some(self) if to == wall => (seen, Right(StepResult.Corrected(self.avatar.pos)))
        case Some(self) =>
          val next = self.copy(avatar = self.avatar.copy(pos = to))
          (seen.copy(online = s.online.updated(id, next)), Right(StepResult.Moved(next)))
    }
    def teleport(actor: Actor, target: Tile): IO[Either[CommandError, SelfStatus]] =
      IO.raiseError(new IllegalStateException("Gateway must not call teleport"))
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

    def status: IO[SelfStatus] = until { case ServerFrame.Status(self) => self }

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
          _ <- b.send(ClientFrame.Step(wall))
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
        val road = Pos(62.5, 35.5)
        for
          _ <- a.status
          _ <- a.send(ClientFrame.Step(road))
          after <- a.status
          _ <- a.send(ClientFrame.Step(wall))
          correction <- a.until { case ServerFrame.Correction(pos) => pos }
        yield
          assertEquals(after.avatar.pos, road)
          assertEquals(correction, road)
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
          assertEquals(forA, List(AvatarView(bob, spawn, Controller.Human)))
          assertEquals(forB, List(AvatarView(alice, spawn, Controller.Human)))
      }
    }
  }

  test("G9 fifteen text frames are accepted in one second and the sixteenth closes with 1008") {
    fixture().use { f =>
      socket(f.gw, alice).use { a =>
        for
          _ <- a.status
          _ <- a.send(ClientFrame.Step(spawn)).replicateA_(15)
          _ <- a.status.replicateA_(15)
          _ <- a.send(ClientFrame.Step(spawn))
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
          _ <- b.send(ClientFrame.Step(spawn))
          // Bob's original Status was queued before this movement. Use a distinct position.
          _ <- b.send(ClientFrame.Step(Pos(62.5, 35.5)))
          moved <- b.until { case ServerFrame.Status(s) if s.avatar.pos == Pos(62.5, 35.5) => s }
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
