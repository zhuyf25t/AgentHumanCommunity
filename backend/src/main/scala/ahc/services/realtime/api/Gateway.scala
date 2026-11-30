package ahc.services.realtime.api

import ahc.services.identity.objects.ActorKind
import ahc.services.identity.objects.IdentityTypes.AccountId
import ahc.services.realtime.objects.*
import ahc.services.realtime.objects.RealtimeTypes.ConnectionId
import ahc.services.world.api.WorldApi
import ahc.services.world.objects.*
import ahc.shared.{Blocker, KeyedLocks}
import ahc.shared.SharedTypes.Timestamp
import cats.effect.{Deferred, IO, Ref, Resource}
import cats.effect.std.{Mutex, Queue, Supervisor}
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
  def agentSeen(account: AccountId): IO[AgentGate]
  def setDelegation(account: AccountId, delegation: ActorKind): IO[AgentGate]

object Gateway:
  private val printer = Printer.noSpaces.copy(dropNullValues = true)
  private def closeFrame(code: Int): WebSocketFrame.Close = WebSocketFrame.Close(code).fold(throw _, identity)

  // A close signal bypasses queued traffic. A stalled writer cannot block other players or grow memory indefinitely.
  private case class Outbox(queue: Queue[IO, WebSocketFrame], closed: Deferred[IO, WebSocketFrame.Close],
                            writer: Mutex[IO]):
    private def enqueue(frame: WebSocketFrame): IO[Unit] =
      queue.tryOffer(frame).flatMap(ok => if ok then IO.unit else closed.complete(closeFrame(1013)).void)
    def offer(frame: WebSocketFrame): IO[Unit] = writer.lock.surround(enqueue(frame))
    def send(frame: ServerFrame): IO[Unit] = offer(WebSocketFrame.Text(printer.print(frame.asJson)))
    // Publish related frames contiguously to this socket. The writer never waits on a reader or the database.
    def sendBatch(frames: List[ServerFrame]): IO[Unit] =
      writer.lock.surround(frames.traverse_(frame => enqueue(WebSocketFrame.Text(printer.print(frame.asJson)))))
    def stream: Stream[IO, WebSocketFrame] =
      Stream.fromQueueUnterminated(queue).interruptWhen(closed.get.as(Right(()))) ++ Stream.eval(closed.get)

  private case class Peer(account: AccountId, out: Outbox, lastSeen: Timestamp, texts: Vector[Timestamp],
                          previous: Ref[IO, Set[AccountId]])
  private case class State(accounts: Map[AccountId, AccountTabs], peers: Map[ConnectionId, Peer],
                           lastBlockers: Map[AccountId, List[Blocker]]):
    def tabs(account: AccountId): AccountTabs = accounts.getOrElse(account, AccountTabs.empty)

  def live(world: WorldApi, timing: GatewayTiming, clock: IO[Timestamp] = Timestamp.now): Resource[IO, Gateway] = // [FROZEN]
    for
      info <- Resource.eval(world.info)
      state <- Resource.eval(Ref.of[IO, State](State(Map.empty, Map.empty, Map.empty)))
      locks <- Resource.eval(KeyedLocks.create[AccountId])
      gateway = new Live(world, info, timing, clock, state, locks)
      _ <- gateway.tasks
    yield gateway

  // Gateway account lock -> world lock for the same account. No world operation calls back into the gateway.
  private class Live(world: WorldApi, info: WorldInfo, timing: GatewayTiming, clock: IO[Timestamp],
                     state: Ref[IO, State], locks: KeyedLocks[AccountId]) extends Gateway:
    private val rules = info.rules
    private def deadline(at: Timestamp, after: FiniteDuration): Timestamp =
      Timestamp.fromInstant(at.instant.plusNanos(after.toNanos))

    private def currentGate(account: AccountId, tabs: AccountTabs): IO[AgentGate] =
      (world.delegation(account), world.agentLastSeen(account), clock).mapN { (delegation, seen, now) =>
        val presence = TabSessions.presence(tabs, delegation, seen)
        AgentGate(presence, Presence.blockers(presence, now, rules))
      }

    def gate(account: AccountId): IO[AgentGate] =
      locks.withKey(account)(state.get.flatMap(s => currentGate(account, s.tabs(account))))

    def agentSeen(account: AccountId): IO[AgentGate] =
      locks.withKey(account)(world.agentSeen(account) *> state.get.flatMap(refreshGate(_, account)))

    def setDelegation(account: AccountId, delegation: ActorKind): IO[AgentGate] =
      locks.withKey(account)(world.setDelegation(account, delegation) *> state.get.flatMap(refreshGate(_, account)))

    // Under the account lock, compare blockers only. A repeated request updates seen without sending a frame.
    private def refreshGate(s: State, account: AccountId): IO[AgentGate] =
      val tabs = s.tabs(account)
      currentGate(account, tabs).flatTap { gate =>
        notifyGate(s, account, gate).whenA(tabs.tabs.nonEmpty && !s.lastBlockers.get(account).contains(gate.blockers))
      }

    private def roles(s: State, changes: List[(ConnectionId, TabRole)]): IO[Unit] =
      changes.traverse_((id, role) => s.peers.get(id).traverse_(_.out.send(ServerFrame.RoleChanged(role))))

    private def notifyGate(s: State, account: AccountId, gate: AgentGate,
                           changes: List[(ConnectionId, TabRole)] = Nil): IO[Unit] =
      val frame = ServerFrame.GateChanged(gate)
      val roles = changes.toMap
      IO.uncancelable { _ =>
        s.tabs(account).tabs.traverse_ { tab =>
          val out = s.peers(tab.id).out
          roles.get(tab.id) match
            case Some(role) => out.sendBatch(List(ServerFrame.RoleChanged(role), frame))
            case None       => out.send(frame)
        } *> state.update(st => st.copy(lastBlockers = st.lastBlockers.updated(account, gate.blockers)))
      }

    // All callers hold this account's lock and re-check the current deadline before leaving.
    private def expireIfDue(account: AccountId, now: Timestamp): IO[Unit] =
      state.get.flatMap { s =>
        (world.leave(account) *> state.update(st => st.copy(accounts = st.accounts - account)))
          .whenA(TabSessions.graceExpired(s.tabs(account), now))
      }

    private def connect(id: ConnectionId, account: AccountId, out: Outbox): IO[Unit] = locks.withKey(account) {
      for
        now <- clock
        _ <- expireIfDue(account, now)
        s <- state.get
        old = s.tabs(account)
        self <- if old == AccountTabs.empty then world.enter(account)
                else world.selfStatus(account).flatMap(_.fold(world.enter(account))(IO.pure))
        (tabs, role) = TabSessions.connect(old, id)
        previous <- Ref.of[IO, Set[AccountId]](Set.empty)
        peer = Peer(account, out, now, Vector.empty, previous)
        // The socket only becomes visible to ping/roster after its initial frame sequence is queued.
        gate <- currentGate(account, tabs)
        _ <- out.send(ServerFrame.Welcome(role, info, gate))
        _ <- out.send(ServerFrame.Status(self))
        withConnection = (st: State) => st.copy(accounts = st.accounts.updated(account, tabs), peers = st.peers.updated(id, peer))
        _ <- notifyGate(withConnection(s), account, gate)
        _ <- state.update(withConnection)
      yield ()
    }

    // Called under the account lock. A policy close and subsequent resource finalization are idempotent.
    private def disconnect(id: ConnectionId, now: Timestamp): IO[Unit] =
      state.get.flatMap { s =>
        s.peers.get(id).traverse_ { peer =>
          val (remaining, changes) = TabSessions.disconnect(s.tabs(peer.account), id, now, rules)
          val tabs = if remaining.tabs.isEmpty then remaining.copy(graceUntil = Some(deadline(now, timing.grace))) else remaining
          state.updateAndGet { st =>
            st.copy(accounts = st.accounts.updated(peer.account, tabs), peers = st.peers - id,
              lastBlockers = if tabs.tabs.isEmpty then st.lastBlockers - peer.account else st.lastBlockers)
          }.flatMap { next =>
            currentGate(peer.account, tabs).flatMap(notifyGate(next, peer.account, _, changes)).whenA(tabs.tabs.nonEmpty)
          }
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

    private def receive(account: AccountId, id: ConnectionId, frame: WebSocketFrame): IO[Unit] = locks.withKey(account) {
      (state.get, clock).tupled.flatMap { (s, now) =>
        s.peers.get(id).traverse_ { peer =>
          val fresh = peer.copy(lastSeen = now)
          def record(updated: Peer): IO[Unit] = state.update(st => st.copy(peers = st.peers.updated(id, updated)))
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
        writer <- Resource.eval(Mutex[IO])
        out = Outbox(queue, closed, writer)
        _ <- Resource.make(connect(id, account, out))(_ => locks.withKey(account)(clock.flatMap(disconnect(id, _))))
      yield (out.stream, _.evalMap(receive(account, id, _)))

    private def rosters: IO[Unit] = state.get.flatMap { s =>
      if s.peers.isEmpty then IO.unit
      else world.avatars.flatMap { avatars =>
        val positions = avatars.map(a => a.accountId -> a.pos).toMap
        val visible = s.peers.valuesIterator.map(_.account).toSet.iterator.map { viewer =>
          viewer -> positions.get(viewer).toList.flatMap(pos =>
            RosterView.visible(pos, avatars.filterNot(_.accountId == viewer), rules))
        }.toMap
        s.peers.values.toList.traverse_ { peer =>
          val nearby = visible(peer.account)
          peer.previous.getAndSet(nearby.iterator.map(_.accountId).toSet).flatMap { previous =>
            val gone = RosterView.gone(previous, nearby).map(ServerFrame.Gone.apply)
            peer.out.sendBatch(gone :+ ServerFrame.Roster(nearby))
          }
        }
      }
    }

    private def timedOut(peer: Peer, now: Timestamp): Boolean =
      now.instant.isAfter(deadline(peer.lastSeen, timing.timeout).instant)

    private def sweepAccount(account: AccountId): IO[Unit] = locks.withKey(account) {
      for
        s <- state.get
        now <- clock
        _ <- s.tabs(account).tabs.traverse_ { tab =>
          val peer = s.peers(tab.id)
          if timedOut(peer, now) then close(tab.id, peer, closeFrame(1001), now)
          else peer.out.closed.tryGet.flatMap(_.traverse_(_ => disconnect(tab.id, now)))
        }
        _ <- expireIfDue(account, now)
        _ <- state.get.flatMap(next => refreshGate(next, account).void.whenA(next.tabs(account).tabs.nonEmpty))
      yield ()
    }

    private def sweep(supervisor: Supervisor[IO], pending: Ref[IO, Set[AccountId]]): IO[Unit] =
      for
        s <- state.get
        now <- clock
        candidates = s.accounts.collect {
          case (account, tabs) if tabs.tabs.nonEmpty || TabSessions.graceExpired(tabs, now) => account
        }.toSet
        // At most one supervised scan per account. An outstanding leave cannot stall later ticks for peers.
        start <- pending.modify { active =>
          val fresh = candidates -- active
          (active ++ fresh, fresh.toList)
        }
        _ <- start.traverse_ { account =>
          supervisor.supervise(sweepAccount(account).handleErrorWith(logTaskError)
            .guarantee(pending.update(_ - account))).void
        }
      yield ()

    private def pings = state.get.flatMap(_.peers.values.toList.traverse_(_.out.offer(WebSocketFrame.Ping())))

    private def logTaskError(error: Throwable): IO[Unit] =
      IO.println(s"网关周期任务出错，将在下轮重试（${error.getClass.getSimpleName}）")

    def tasks: Resource[IO, Unit] =
      def runEvery(interval: FiniteDuration, task: IO[Unit]): Resource[IO, Unit] =
        val ticks = Stream.awakeEvery[IO](interval).evalMap(_ => task.handleErrorWith(logTaskError))
        Resource.make(ticks.compile.drain.start)(_.cancel).void
      for
        supervisor <- Supervisor[IO]
        pending <- Resource.eval(Ref.of[IO, Set[AccountId]](Set.empty))
        _ <- runEvery(timing.roster, rosters)
        _ <- runEvery(timing.ping, pings)
        _ <- runEvery(timing.sweep, sweep(supervisor, pending))
      yield ()
