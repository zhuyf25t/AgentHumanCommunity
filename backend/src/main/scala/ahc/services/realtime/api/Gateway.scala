package ahc.services.realtime.api

import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.objects.*
import ahc.services.realtime.objects.RealtimeTypes.ConnectionId
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{Mutex, Queue}
import cats.syntax.all.*
import fs2.{Pipe, Stream}
import io.circe.Printer
import io.circe.parser.decode
import io.circe.syntax.*
import org.http4s.websocket.WebSocketFrame

import java.util.UUID
import scala.concurrent.duration.*

final case class GatewayTiming(ping: FiniteDuration, timeout: FiniteDuration, grace: FiniteDuration,
                               roster: FiniteDuration, sweep: FiniteDuration) // [FROZEN]

object GatewayTiming:
  def from(rules: GameRules): GatewayTiming =
    GatewayTiming(rules.wsPingSec.seconds, rules.connectionTimeoutSec.seconds, rules.presenceGraceSec.seconds,
      100.millis, 1.second)

trait Gateway: // [FROZEN]
  def session(account: AccountId): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])]
  def gate(account: AccountId): IO[AgentGate]

object Gateway:
  private val printer = Printer.noSpaces.copy(dropNullValues = true)
  private def closeFrame(code: Int): WebSocketFrame.Close = WebSocketFrame.Close(code).fold(throw _, identity)

  // A close signal bypasses queued traffic. A stalled writer cannot block other players or grow memory indefinitely.
  private case class Outbox(queue: Queue[IO, WebSocketFrame], closed: Deferred[IO, WebSocketFrame.Close]):
    def offer(frame: WebSocketFrame): IO[Unit] =
      queue.tryOffer(frame).flatMap(ok => if ok then IO.unit else closed.complete(closeFrame(1013)).void)
    def send(frame: ServerFrame): IO[Unit] = offer(WebSocketFrame.Text(printer.print(frame.asJson)))
    def stream: Stream[IO, WebSocketFrame] =
      Stream.fromQueueUnterminated(queue).interruptWhen(closed.get.as(Right(()))) ++ Stream.eval(closed.get)

  private case class Peer(account: AccountId, out: Outbox, lastSeen: Timestamp, texts: Vector[Timestamp],
                          previous: Set[AccountId])
  private case class State(accounts: Map[AccountId, AccountTabs], peers: Map[ConnectionId, Peer]):
    def tabs(account: AccountId): AccountTabs = accounts.getOrElse(account, AccountTabs.empty)

  def live(world: WorldApi, timing: GatewayTiming, clock: IO[Timestamp] = Timestamp.now): Resource[IO, Gateway] = // [FROZEN]
    for
      info <- Resource.eval(world.info)
      state <- Resource.eval(Ref.of[IO, State](State(Map.empty, Map.empty)))
      lock <- Resource.eval(Mutex[IO])
      gateway = new Live(world, info, timing, clock, state, lock)
      _ <- gateway.tasks
    yield gateway

  // Hold the same lock when publishing role changes, authorizing a step, or applying a world enter/leave.
  // In particular an expired leave must never finish after a reconnect has entered the same account.
  private class Live(world: WorldApi, info: WorldInfo, timing: GatewayTiming, clock: IO[Timestamp],
                     state: Ref[IO, State], lock: Mutex[IO]) extends Gateway:
    private val rules = info.rules
    private def deadline(at: Timestamp, after: FiniteDuration): Timestamp =
      Timestamp.fromInstant(at.instant.plusNanos(after.toNanos))

    private def currentGate(tabs: AccountTabs, now: Timestamp): AgentGate =
      val presence = TabSessions.presence(tabs)
      AgentGate(presence, Presence.blockers(presence, now, rules))

    def gate(account: AccountId): IO[AgentGate] =
      lock.lock.surround((state.get, clock).mapN((s, now) => currentGate(s.tabs(account), now)))

    private def roles(s: State, changes: List[(ConnectionId, TabRole)]): IO[Unit] =
      changes.traverse_((id, role) => s.peers.get(id).traverse_(_.out.send(ServerFrame.RoleChanged(role))))

    private def notifyGate(s: State, account: AccountId, now: Timestamp): IO[Unit] =
      val tabs = s.tabs(account)
      val frame = ServerFrame.GateChanged(currentGate(tabs, now))
      tabs.tabs.traverse_(tab => s.peers(tab.id).out.send(frame))

    private def expire(account: AccountId): IO[Unit] =
      world.leave(account) *> state.update(s => s.copy(accounts = s.accounts - account))

    private def connect(id: ConnectionId, account: AccountId, out: Outbox): IO[Unit] = lock.lock.surround {
      for
        now <- clock
        prior <- state.get
        _ <- expire(account).whenA(TabSessions.graceExpired(prior.tabs(account), now))
        s <- state.get
        old = s.tabs(account)
        self <- if old == AccountTabs.empty then world.enter(account)
                else world.selfStatus(account).flatMap(_.fold(world.enter(account))(IO.pure))
        (tabs, role) = TabSessions.connect(old, id)
        next = State(s.accounts.updated(account, tabs), s.peers.updated(id, Peer(account, out, now, Vector.empty, Set.empty)))
        _ <- state.set(next)
        _ <- out.send(ServerFrame.Welcome(role, info, currentGate(tabs, now)))
        _ <- out.send(ServerFrame.Status(self))
        _ <- notifyGate(next, account, now)
      yield ()
    }

    // Called under lock, also for policy closes. Resource finalization may subsequently call this again.
    private def disconnect(id: ConnectionId, now: Timestamp): IO[Unit] =
      state.get.flatMap { s =>
        s.peers.get(id).traverse_ { peer =>
          val (remaining, changes) = TabSessions.disconnect(s.tabs(peer.account), id, now, rules)
          val tabs = if remaining.tabs.isEmpty then remaining.copy(graceUntil = Some(deadline(now, timing.grace))) else remaining
          val next = State(s.accounts.updated(peer.account, tabs), s.peers - id)
          state.set(next) *> roles(next, changes) *> notifyGate(next, peer.account, now)
        }
      }

    private def close(id: ConnectionId, peer: Peer, frame: WebSocketFrame.Close, now: Timestamp): IO[Unit] =
      peer.out.closed.complete(frame) *> disconnect(id, now)

    private def command(s: State, id: ConnectionId, peer: Peer, input: ClientFrame): IO[Unit] =
      val tabs = s.tabs(peer.account)
      input match
        case ClientFrame.TakeOver =>
          val (next, changes) = TabSessions.takeOver(tabs, id)
          state.update(st => st.copy(accounts = st.accounts.updated(peer.account, next))) *> roles(s, changes)
        case ClientFrame.Step(to) =>
          if !tabs.tabs.exists(t => t.id == id && t.role == TabRole.Pilot) then IO.unit
          else world.step(peer.account, to).flatMap {
            case Right(StepResult.Moved(self)) => peer.out.send(ServerFrame.Status(self))
            case Right(StepResult.Corrected(pos)) => peer.out.send(ServerFrame.Correction(pos))
            case Left(_) => IO.unit
          }

    private def receive(id: ConnectionId, frame: WebSocketFrame): IO[Unit] = lock.lock.surround {
      (state.get, clock).tupled.flatMap { (s, now) =>
        s.peers.get(id).traverse_ { peer =>
          val fresh = peer.copy(lastSeen = now)
          def record(updated: Peer): IO[Unit] = state.set(s.copy(peers = s.peers.updated(id, updated)))
          frame match
            case text: WebSocketFrame.Text =>
              val recent = peer.texts.filter(t => now.isBefore(deadline(t, 1.second))) :+ now
              if recent.size > 15 then close(id, peer, closeFrame(1008), now)
              else decode[ClientFrame](text.str) match
                case Left(_) => close(id, peer, closeFrame(1003), now)
                case Right(input) => record(fresh.copy(texts = recent)) *> command(s, id, peer, input)
            case end: WebSocketFrame.Close => close(id, peer, end, now)
            case _: WebSocketFrame.Pong | _: WebSocketFrame.Ping => record(fresh)
            case _ => close(id, peer, closeFrame(1003), now)
        }
      }
    }

    def session(account: AccountId): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])] =
      for
        id <- Resource.eval(IO(ConnectionId(UUID.randomUUID())))
        queue <- Resource.eval(Queue.bounded[IO, WebSocketFrame](128))
        closed <- Resource.eval(Deferred[IO, WebSocketFrame.Close])
        out = Outbox(queue, closed)
        _ <- Resource.make(connect(id, account, out))(_ => lock.lock.surround(clock.flatMap(disconnect(id, _))))
      yield (out.stream, _.evalMap(receive(id, _)))

    private def rosters: IO[Unit] = state.get.flatMap { s =>
      if s.peers.isEmpty then IO.unit
      else world.avatars.flatMap { avatars =>
        val positions = avatars.map(a => a.accountId -> a.pos).toMap
        val visible = s.peers.valuesIterator.map(_.account).toSet.iterator.map { viewer =>
          viewer -> positions.get(viewer).toList.flatMap(pos =>
            RosterView.visible(pos, avatars.filterNot(_.accountId == viewer), rules))
        }.toMap
        s.peers.toList.traverse { (id, peer) =>
          val nearby = visible(peer.account)
          val gone = RosterView.gone(peer.previous, nearby)
          val next = peer.copy(previous = nearby.iterator.map(_.accountId).toSet)
          gone.traverse_(a => peer.out.send(ServerFrame.Gone(a))) *>
            peer.out.send(ServerFrame.Roster(nearby)).as(id -> next)
        }.flatMap(updated => state.set(s.copy(peers = updated.toMap)))
      }
    }

    private def sweep: IO[Unit] = (state.get, clock).tupled.flatMap { (s, now) =>
      s.peers.toList.traverse_ { (id, peer) =>
        if now.instant.isAfter(deadline(peer.lastSeen, timing.timeout).instant) then close(id, peer, closeFrame(1001), now)
        else peer.out.closed.tryGet.flatMap(_.traverse_(_ => disconnect(id, now)))
      } *> state.get.flatMap(_.accounts.toList.traverse_ { (account, tabs) =>
        expire(account).whenA(TabSessions.graceExpired(tabs, now))
      })
    }

    private def pings = state.get.flatMap(_.peers.values.toList.traverse_(_.out.offer(WebSocketFrame.Ping())))

    def tasks: Resource[IO, Unit] =
      def runEvery(interval: FiniteDuration, task: IO[Unit]): Resource[IO, Unit] =
        val ticks = Stream.awakeEvery[IO](interval).evalMap { _ =>
          lock.lock.surround(task).handleErrorWith(error =>
            IO.println(s"网关周期任务出错，将在下轮重试（${error.getClass.getSimpleName}）"))
        }
        Resource.make(ticks.compile.drain.start)(_.cancel).void
      runEvery(timing.roster, rosters) *> runEvery(timing.ping, pings) *> runEvery(timing.sweep, sweep)
