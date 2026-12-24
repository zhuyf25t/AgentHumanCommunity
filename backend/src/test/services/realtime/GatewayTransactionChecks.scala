package services.realtime

import cats.effect.IO
import cats.syntax.all.*
import io.circe.Json
import org.http4s.websocket.WebSocketFrame
import scala.concurrent.duration.*
import scodec.bits.ByteVector
import services.agent.objects.AskId
import services.identity.api.LogoutMessage
import services.identity.objects.{SessionIssued, SessionToken}
import services.realtime.api.*
import services.realtime.objects.*
import services.realtime.utils.{Peer, SocketProtocol}
import services.system.api.{APIMessage, Connection, Transactions}
import services.system.objects.{CommandError, ConflictReason}
import services.world.WorldFixture
import services.world.objects.WorldEvent

/** Exercise the transaction boundary including a rollback after a candidate pilot was chosen. */
private[realtime] object GatewayTransactionChecks:
  private val rollback = CommandError.Conflict(ConflictReason.StaleWorld)

  private def success[A](action: IO[Either[CommandError, A]]): IO[A] =
    action.flatMap(r => IO.fromEither(r.left.map(e => new AssertionError(e.toString))))

  private def welcome(peer: Peer): IO[PageGrant] = PilotFixture.read(peer).map {
    case ServerFrame.Welcome(grant, _, _) => grant
    case _ => throw new AssertionError("Expected an initial Welcome")
  }

  private def lease(grant: PageGrant): PilotLeaseId = grant match
    case PageGrant.Pilot(value) => value
    case _ => throw new AssertionError("Expected a Pilot")

  private def leaseAt(peer: Peer)(using runtime: RealtimeRuntime): IO[PilotLeaseId] =
    runtime.state.get.flatMap(state =>
      IO.fromOption(state.leases.get(peer.id))(new AssertionError("No current lease")))

  private def handoff(first: Peer, second: Peer, session: SessionIssued)
      (using runtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    val account = session.actor.account.id
    for
      original <- leaseAt(first)
      state <- runtime.state.get
      previous = state.tabs(account).tabs.find(_.id == second.id).getOrElse(
        throw new AssertionError("Expected second tab"))
      action = TakeOverMessage(account, second.id, previous.revision)
      result <- tx.run(new APIMessage[Either[CommandError, Unit]]:
        override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
          action.plan(connection).map(_.flatMap(_ => Left(rollback)))
      )
      _ = assert(result == Left(rollback))
      retained <- runtime.boundTo(account, original, session.session)
      foreign <- runtime.boundTo(account, original, SessionToken.fromCookie("not-a-login"))
      after <- runtime.state.get
      _ = assert(retained && !foreign && after.leases == state.leases)
      _ <- success(tx.run(action))
      noReplay <- tx.run(action)
      _ = assert(noReplay.isLeft)
      current <- leaseAt(second)
      old <- runtime.boundTo(account, original, session.session)
      _ = assert(!old && current != original)
      _ <- SocketProtocol.receive(first, WebSocketFrame.Text("""{"kind":"TakeOver"}"""))
      renewed <- leaseAt(first)
      _ = assert(renewed != original && renewed != current)
    yield ()

  private def deliveries(owner: Peer, other: Peer)
      (using runtime: RealtimeRuntime, tx: Transactions): IO[Unit] =
    val ask = Json.fromString("12345678-1234-1234-1234-123456789012").as[AskId].fold(throw _, identity)
    for
      gate <- success(tx.run(GateMessage(owner.account)))
      unauthorized = BusItem.Domain(Set(other.account), Event.World(WorldEvent.GateChanged(owner.account, gate)))
      rejected <- tx.live(PublishRealtimeMessage(unauthorized))
      _ = assert(rejected.isLeft)
      _ <- success(tx.live(PublishRealtimeMessage(BusItem.AskClosed(owner.account, ask))))
      _ <- success(tx.live(NotifyCampusMessage()))
      _ <- waitFor(owner, ServerFrame.Relay(Event.AskClosed(ask)))
      marker <- PilotFixture.read(other)
      _ = assert(marker == ServerFrame.CampusChanged)
    yield ()

  private def waitFor(peer: Peer, wanted: ServerFrame): IO[Unit] =
    def read: IO[Unit] =
      PilotFixture.read(peer).flatMap(frame => if frame == wanted then IO.unit else IO.defer(read))
    read.timeout(5.seconds)

  private def controlFrames(peer: Peer)(using runtime: RealtimeRuntime): IO[Unit] =
    val bytes = ByteVector(1, 3, 5, 7)
    for
      _ <- SocketProtocol.receive(peer, WebSocketFrame.Ping(bytes))
      pong <- peer.out.stream.collect { case frame: WebSocketFrame.Pong => frame }
        .take(1).compile.lastOrError.timeout(3.seconds)
      _ = assert(pong.data == bytes)
      _ <- SocketProtocol.receive(peer, WebSocketFrame.Text("""{"kind":"TakeOver","kind":"TakeOver"}"""))
      closed <- peer.out.stream.compile.lastOrError
      _ = assert(closed == services.realtime.utils.Outbox.malformed)
      first <- peer.ended
      _ <- SocketProtocol.receive(peer, WebSocketFrame.Pong(bytes))
      last <- peer.ended
      _ = assert(first.isDefined && first == last)
    yield ()

  private[realtime] def run: IO[Unit] = WorldFixture.resource().use { fixture =>
    given RealtimeRuntime = fixture.realtime
    given Transactions = fixture.tx
    for
      session <- fixture.register("gateway_a")
      unrelated <- fixture.register("gateway_b")
      _ <- PilotFixture.connect(session, PageKind.World).use { first =>
        for
          original <- welcome(first).map(lease)
          _ <- PilotFixture.connect(session, PageKind.World).use { second =>
            for
              occupied <- welcome(second)
              _ = assert(occupied == PageGrant.Occupied)
              _ <- handoff(first, second, session)
              _ <- PilotFixture.connect(unrelated, PageKind.Home).use { other =>
                for
                  monitor <- welcome(other)
                  _ = assert(monitor == PageGrant.Monitor)
                  _ <- deliveries(first, other)
                  _ <- controlFrames(second)
                  _ <- success(fixture.tx.run(LogoutMessage(Some(session.session))(using fixture.realtime.disconnect)))
                  old <- fixture.realtime.boundTo(first.account, original, session.session)
                  valid <- fixture.realtime.now.flatMap(other.active)
                  invalid <- fixture.realtime.now.flatMap(first.active)
                  _ = assert(!old && valid && !invalid)
                yield ()
              }
            yield ()
          }
        yield ()
      }
      state <- fixture.realtime.state.get
      _ = assert(state.peers.isEmpty && state.leases.isEmpty)
    yield ()
  }
