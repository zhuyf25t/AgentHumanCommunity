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
  private[ahc] def refreshMovementStatus(account: AccountId): IO[Unit]
  def session(account: AccountId, home: Boolean = false): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])]
  def gate(account: AccountId): IO[AgentGate]
  def agentSeen(account: AccountId): IO[AgentGate]
  def setDelegation(account: AccountId, delegation: ActorKind): IO[AgentGate]

object Gateway:
  private val printer = Printer.noSpaces.copy(dropNullValues = true)
  private def textFrame(frame: ServerFrame): WebSocketFrame.Text = WebSocketFrame.Text(printer.print(frame.asJson))
  private def closeFrame(code: Int): WebSocketFrame.Close = WebSocketFrame.Close(code).fold(throw _, identity)
  private def correction(rewind: Rewind): ServerFrame = ServerFrame.Correction(rewind.tile, rewind.seq)

  // A close signal bypasses queued traffic. A stalled writer cannot block other players or grow memory indefinitely.
  private case class Outbox(queue: Queue[IO, WebSocketFrame], closed: Deferred[IO, WebSocketFrame.Close],
                            writer: Mutex[IO], lastStatus: Ref[IO, Option[(AvatarView, Option[Route])]]):
    private def enqueue(frame: WebSocketFrame, avatar: Option[(AvatarView, Option[Route])] = None): IO[Unit] =
      queue.tryOffer(frame).flatMap { ok =>
        if ok then avatar.traverse_(view => lastStatus.set(Some(view)))
        else closed.complete(closeFrame(1013)).void
      }
    private def enqueueServer(frame: ServerFrame): IO[Unit] = frame match
      case ServerFrame.Status(self, _) => IO.uncancelable(_ => enqueue(textFrame(frame), Some((self.avatar, self.route))))
      case _ => enqueue(textFrame(frame))
    def offer(frame: WebSocketFrame): IO[Unit] = writer.lock.surround(enqueue(frame))
    def send(frame: ServerFrame): IO[Unit] = writer.lock.surround(enqueueServer(frame))
    // Publish related frames contiguously to this socket. The writer never waits on a reader or the database.
    def sendBatch(frames: List[ServerFrame]): IO[Unit] =
      writer.lock.surround(frames.traverse_(enqueueServer))
    def stream: Stream[IO, WebSocketFrame] =
      Stream.fromQueueUnterminated(queue).interruptWhen(closed.get.as(Right(()))) ++ Stream.eval(closed.get)

  private case class Peer(account: AccountId, home: Boolean, out: Outbox, lastSeen: Timestamp, texts: Vector[Timestamp],
                          previous: Ref[IO, Set[AccountId]])
  // Reference equality lets an optimistic reader detect publications with the same blockers.
  private final class GatePublication(val blockers: List[Blocker])

  private case class State(accounts: Map[AccountId, AccountTabs], peers: Map[ConnectionId, Peer],
                           published: Map[AccountId, GatePublication], reconciling: Set[AccountId],
                           busBlockers: Map[AccountId, List[Blocker]], activeAgents: Set[AccountId]):
    def tabs(account: AccountId): AccountTabs = accounts.getOrElse(account, AccountTabs.empty)
    def outboxes(account: AccountId): Vector[Outbox] = tabs(account).tabs.map(tab => peers(tab.id).out)
    def activeOutboxes(account: AccountId): Vector[Outbox] =
      tabs(account).tabs.collect { case Tab(id, TabRole.Monitor | TabRole.Pilot) => peers(id).out }
    def hasCurrentBlockers(account: AccountId, gate: AgentGate): Boolean =
      published.get(account).fold(!accounts.contains(account))(_.blockers == gate.blockers)
    def hasPublishedGate(account: AccountId, gate: AgentGate): Boolean =
      busBlockers.get(account).contains(gate.blockers)

  def live(world: WorldApi, timing: GatewayTiming, clock: IO[Timestamp] = Timestamp.now,
           bus: EventBus = EventBus.noop): Resource[IO, Gateway] = // [FROZEN]
    for
      info <- Resource.eval(world.info)
      state <- Resource.eval(Ref.of[IO, State](State(Map.empty, Map.empty, Map.empty, Set.empty, Map.empty, Set.empty)))
      locks <- Resource.eval(KeyedLocks.create[AccountId])
      gateway = new Live(world, info, timing, clock, state, locks, bus)
      _ <- gateway.tasks
    yield gateway

  // Gateway account lock -> world lock for the same account. No world operation calls back into the gateway.
  private class Live(world: WorldApi, info: WorldInfo, timing: GatewayTiming, clock: IO[Timestamp],
                     state: Ref[IO, State], locks: KeyedLocks[AccountId], bus: EventBus) extends Gateway:
    private val rules = info.rules
    private def deadline(at: Timestamp, after: FiniteDuration): Timestamp =
      Timestamp.fromInstant(at.instant.plusNanos(after.toNanos))

    private def currentGate(account: AccountId, tabs: AccountTabs, time: IO[Timestamp] = clock): IO[AgentGate] =
      (world.delegation(account), world.agentLastSeen(account), time).mapN { (delegation, seen, now) =>
        val presence = TabSessions.presence(tabs, delegation, seen)
        AgentGate(presence, Presence.blockers(presence, now, rules))
      }

    def gate(account: AccountId): IO[AgentGate] =
      locks.withKey(account) {
        state.get.flatMap(s => currentGate(account, s.tabs(account)).flatTap(publishGate(account, _, s)))
      }

    def agentSeen(account: AccountId): IO[AgentGate] =
      for
        _ <- world.agentSeen(account)
        before <- state.get
        gate <- currentGate(account, before.tabs(account))
        matchesPublication = !before.reconciling.contains(account) &&
          before.hasCurrentBlockers(account, gate) && before.hasPublishedGate(account, gate)
        online <- if matchesPublication && gate.blockers.isEmpty then world.selfStatus(account).map(_.isDefined)
                  else IO.pure(true)
        after <- state.get
        latestTabs = after.tabs(account)
        stable = !after.reconciling.contains(account) &&
          before.published.get(account) == after.published.get(account) && after.hasPublishedGate(account, gate) &&
          gate.presence.worldPages == latestTabs.tabs.size &&
          gate.presence.browserGraceUntil == latestTabs.graceUntil
        result <- if matchesPublication && online && stable then IO.pure(gate)
                  else locks.withKey(account)(whileReconciling(account)(reconcileLatest(account)))
      yield result

    def setDelegation(account: AccountId, delegation: ActorKind): IO[AgentGate] =
      locks.withKey(account) {
        whileReconciling(account) {
          IO.uncancelable { _ =>
            world.delegation(account).flatMap { previous =>
              world.setDelegation(account, delegation) *> reconcileLatest(account, Some(previous))
            }
          }
        }
      }

    // Mark the account before computing a gate that may trigger a world mutation.
    // An Agent request racing an in-flight leave must wait and recheck under the account lock.
    private def whileReconciling[A](account: AccountId)(action: IO[A]): IO[A] =
      Resource.make(state.update(s => s.copy(reconciling = s.reconciling + account))) { _ =>
        state.update(s => s.copy(reconciling = s.reconciling - account))
      }.use(_ => action)

    private def reconcileLatest(account: AccountId, previousDelegation: Option[ActorKind] = None): IO[AgentGate] =
      (state.get, clock).tupled.flatMap { (s, now) =>
        reconcile(account, now, s.tabs(account), previousDelegation = previousDelegation)
      }

    private def publishWorld(account: AccountId, event: WorldEvent): IO[Unit] =
      IO.defer(bus.publish(Set(account), Event.World(event))).handleErrorWith(logEventError("发布"))

    // The account lock orders publications. Keep the last blockers after the final page has gone.
    private def publishGate(account: AccountId, gate: AgentGate, previous: State): IO[Unit] =
      if previous.hasPublishedGate(account, gate) then IO.unit
      else IO.uncancelable { _ =>
        state.update { s =>
          val activeAgents =
            if gate.blockers.contains(Blocker.AgentOffline) then s.activeAgents - account else s.activeAgents + account
          s.copy(busBlockers = s.busBlockers.updated(account, gate.blockers), activeAgents = activeAgents)
        } *> publishWorld(account, WorldEvent.GateChanged(account, gate))
      }

    private def roles(s: State, changes: List[(ConnectionId, TabRole)]): IO[Unit] =
      changes.traverse_((id, role) => s.peers.get(id).traverse_(_.out.send(ServerFrame.RoleChanged(role))))

    private def notifyGate(tabs: AccountTabs, peers: Map[ConnectionId, Peer], gate: Option[AgentGate],
                           changes: List[(ConnectionId, TabRole)], entered: Option[SelfStatus],
                           joining: Option[ConnectionId]): IO[Unit] =
      val gateFrames = gate.map(ServerFrame.GateChanged.apply).toList
      val statusFrames = entered.map(ServerFrame.Status(_)).toList
      val roles = changes.toMap
      tabs.tabs.traverse_ { tab =>
        val roleFrames = roles.get(tab.id).map(ServerFrame.RoleChanged.apply).toList
        val frames = roleFrames ++ gateFrames ++ (if joining.contains(tab.id) then Nil else statusFrames)
        peers(tab.id).out.sendBatch(frames).whenA(frames.nonEmpty)
      }

    // The caller holds the Gateway account lock and marks the account as reconciling.
    private def reconcile(account: AccountId, now: Timestamp, tabs: AccountTabs,
                          changes: List[(ConnectionId, TabRole)] = Nil, presenceChanged: Boolean = false,
                          joining: Option[(ConnectionId, Peer)] = None,
                          previousDelegation: Option[ActorKind] = None): IO[AgentGate] =
      for
        previous <- state.get
        gate <- currentGate(account, tabs, IO.pure(now))
        delegation = gate.presence.delegation
        shouldBeOnline = delegation match
          case ActorKind.Agent => gate.blockers.isEmpty
          case ActorKind.Human => tabs.tabs.nonEmpty || tabs.graceUntil.exists(now.isBefore)
        current <- world.selfStatus(account)
        entered <- if shouldBeOnline && current.isEmpty then world.enter(account).map(Some(_)) else IO.pure(None)
        _ <- world.leave(account).whenA(!shouldBeOnline && current.nonEmpty)
        // A Human TakeOver changes the Pilot without changing which tab opened first.
        peers = joining.fold(previous.peers) { (id, peer) => previous.peers.updated(id, peer) }
        home = tabs.tabs.iterator.collect { case tab if peers(tab.id).home => tab.id }.toSet
        needsRoles = tabs.tabs.exists(tab => (tab.role == TabRole.Monitor) != (home(tab.id) || delegation == ActorKind.Agent))
        (assigned, reassigned) = if needsRoles then TabSessions.assignRoles(tabs, delegation, home) else (tabs, Nil)
        gateChanged = presenceChanged || !previous.hasCurrentBlockers(account, gate)
        controlChanged = entered.nonEmpty || current.exists(_ => !shouldBeOnline || previousDelegation.exists(_ != delegation))
        controller = entered.orElse(current).filter(_ => shouldBeOnline).map(_.avatar.controller)
        _ <- IO.uncancelable { _ =>
          joining.traverse_ { (_, peer) =>
            val welcome = ServerFrame.Welcome(assigned.tabs.last.role, info, gate)
            val status = entered.orElse(current).filter(_ => shouldBeOnline).map(ServerFrame.Status(_))
            peer.out.sendBatch(welcome :: status.toList)
          } *> notifyGate(assigned, peers, Option.when(gateChanged)(gate), changes ++ reassigned, entered, joining.map(_._1)) *>
            state.update { s =>
              val nextPeers = joining.fold(s.peers) { (id, peer) => s.peers.updated(id, peer) }
              if assigned == AccountTabs.empty then
                s.copy(accounts = s.accounts - account, peers = nextPeers, published = s.published - account)
              else
                s.copy(accounts = s.accounts.updated(account, assigned), peers = nextPeers,
                  published = s.published.updated(account, new GatePublication(gate.blockers)))
            } *> publishWorld(account, WorldEvent.ControlChanged(account, controller)).whenA(controlChanged) *>
            publishGate(account, gate, previous)
        }
      yield gate

    // All callers hold this account's lock and re-check the current deadline before leaving.
    private def expireIfDue(account: AccountId, now: Timestamp): IO[Unit] =
      state.get.flatMap { s =>
        reconcile(account, now, AccountTabs.empty).void.whenA(TabSessions.graceExpired(s.tabs(account), now))
      }

    private def connect(id: ConnectionId, account: AccountId, out: Outbox, home: Boolean): IO[Unit] = locks.withKey(account) {
      whileReconciling(account) {
        for
          now <- clock
          _ <- expireIfDue(account, now)
          s <- state.get
          delegation <- world.delegation(account)
          (tabs, _) = TabSessions.connect(s.tabs(account), id, delegation, home)
          previous <- Ref.of[IO, Set[AccountId]](Set.empty)
          connectedAt <- clock
          peer = Peer(account, home, out, connectedAt, Vector.empty, previous)
          // Ping and roster only see the new socket after its initial frames have been queued.
          _ <- reconcile(account, connectedAt, tabs, presenceChanged = true, joining = Some(id -> peer))
        yield ()
      }
    }

    // Called under the account lock. A policy close and subsequent resource finalization are idempotent.
    private def disconnect(id: ConnectionId, now: Timestamp): IO[Unit] =
      state.get.flatMap { s =>
        s.peers.get(id).traverse_ { peer =>
          whileReconciling(peer.account) {
            val (remaining, changes) = TabSessions.disconnect(s.tabs(peer.account), id, now, rules)
            val tabs = if remaining.tabs.isEmpty then remaining.copy(graceUntil = Some(deadline(now, timing.grace))) else remaining
            state.update { st =>
              st.copy(accounts = st.accounts.updated(peer.account, tabs), peers = st.peers - id)
            } *> reconcile(peer.account, now, tabs, changes, presenceChanged = true).void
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
        case ClientFrame.Walk(dir, seq) =>
          if !tabs.tabs.exists(t => t.id == id && t.role == TabRole.Pilot) then IO.unit
          else world.walk(peer.account, dir, seq).flatMap {
            case Right(result) =>
              val reply = result match
                case WalkResult.Accepted(self) => ServerFrame.Status(self, seq)
                case WalkResult.Corrected(rewind) => correction(rewind)
              world.takeCorrection(peer.account).flatMap { earlier =>
                peer.out.sendBatch(earlier.toList.map(correction) :+ reply)
              }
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

    def session(account: AccountId, home: Boolean): Resource[IO, (Stream[IO, WebSocketFrame], Pipe[IO, WebSocketFrame, Unit])] =
      for
        id <- Resource.eval(IO(ConnectionId(UUID.randomUUID())))
        queue <- Resource.eval(Queue.bounded[IO, WebSocketFrame](128))
        closed <- Resource.eval(Deferred[IO, WebSocketFrame.Close])
        writer <- Resource.eval(Mutex[IO])
        lastStatus <- Resource.eval(Ref.of[IO, Option[(AvatarView, Option[Route])]](None))
        out = Outbox(queue, closed, writer, lastStatus)
        _ <- Resource.make(connect(id, account, out, home))(_ => locks.withKey(account)(clock.flatMap(disconnect(id, _))))
      yield (out.stream, _.evalMap(receive(account, id, _)))

    private def rosters(supervisor: Supervisor[IO], pendingStatuses: Ref[IO, Set[AccountId]]): IO[Unit] =
      state.get.flatMap { s =>
        if s.peers.isEmpty then IO.unit
        else world.avatars.flatMap { avatars =>
          val byAccount = avatars.map(a => a.accountId -> a).toMap
          val viewers = s.peers.valuesIterator.map(_.account).toSet
          val visible = viewers.iterator.map { viewer =>
            viewer -> byAccount.get(viewer).toList.flatMap(avatar =>
              RosterView.visible(world.visible(avatar.tile), avatars.filterNot(_.accountId == viewer)))
          }.toMap
          s.peers.values.toList.traverse_ { peer =>
            val nearby = visible(peer.account)
            peer.previous.getAndSet(nearby.iterator.map(_.accountId).toSet).flatMap { previous =>
              val gone = RosterView.gone(previous, nearby).map(ServerFrame.Gone.apply)
              peer.out.sendBatch(gone :+ ServerFrame.Roster(nearby))
            }
          } *> viewers.toList.traverse_ { account =>
            // Coalesce status refreshes while a previous read for this account is in progress.
            pendingStatuses.modify { pending =>
              (pending + account, !pending.contains(account))
            }.flatMap { start =>
              supervisor.supervise(refreshMovementStatus(account).handleErrorWith(logTaskError)
                .guarantee(pendingStatuses.update(_ - account))).void.whenA(start)
            }.whenA(s.activeOutboxes(account).nonEmpty)
          }
        }
      }

    private[ahc] def refreshMovementStatus(account: AccountId): IO[Unit] = locks.withKey(account) {
      state.get.map(_.activeOutboxes(account)).flatMap { outboxes =>
        // Recheck under the same lock as role changes and the other Status senders.
        world.selfStatus(account).flatMap {
          case Some(self) =>
            world.takeCorrection(account).flatMap(_.traverse_(rewind => outboxes.traverse_(_.send(correction(rewind))))) *>
              outboxes.traverse_ { out =>
              out.lastStatus.get.flatMap(previous =>
                out.send(ServerFrame.Status(self)).whenA(!previous.contains((self.avatar, self.route))))
            }
          case None => outboxes.traverse_(_.lastStatus.set(None))
        }.whenA(outboxes.nonEmpty)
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
        current <- state.get
        tabs = current.tabs(account)
        _ <- if TabSessions.graceExpired(tabs, now) then whileReconciling(account)(expireIfDue(account, now))
             else currentGate(account, tabs, IO.pure(now)).flatMap { gate =>
               if current.hasCurrentBlockers(account, gate) then publishGate(account, gate, current)
               else whileReconciling(account)(reconcileLatest(account).void)
             }
      yield ()
    }

    private def sweep(supervisor: Supervisor[IO], pending: Ref[IO, Set[AccountId]]): IO[Unit] =
      for
        s <- state.get
        // An Agent can time out even after the last WorldPage's grace has ended.
        candidates = s.accounts.keySet ++ s.activeAgents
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

    private def deliver(item: BusItem): IO[Unit] = item match
      case BusItem.Domain(_, Event.World(WorldEvent.GateChanged(_, _))) => IO.unit
      case BusItem.Domain(audience, event) =>
        state.get.flatMap { s =>
          val frame = textFrame(ServerFrame.Relay(event))
          audience.toList.traverse_(account => s.outboxes(account).traverse_(_.offer(frame)))
        }
      case BusItem.SelfChanged(account) =>
        // A Step uses the same lock, so a status read here cannot overtake its newer Status frame.
        locks.withKey(account) {
          state.get.map(_.outboxes(account)).flatMap { outboxes =>
            if outboxes.isEmpty then IO.unit
            else world.selfStatus(account).flatMap(_.traverse_ { self =>
              outboxes.traverse_(_.send(ServerFrame.Status(self)))
            })
          }
        }

    private def logEventError(action: String)(error: Throwable): IO[Unit] =
      IO.println(s"网关${action}事件出错（${error.getClass.getSimpleName}）")

    private def logTaskError(error: Throwable): IO[Unit] =
      IO.println(s"网关周期任务出错，将在下轮重试（${error.getClass.getSimpleName}）")

    def tasks: Resource[IO, Unit] =
      def runEvery(interval: FiniteDuration, task: IO[Unit]): Resource[IO, Unit] =
        val ticks = Stream.awakeEvery[IO](interval).evalMap(_ => task.handleErrorWith(logTaskError))
        Resource.make(ticks.compile.drain.start)(_.cancel).void
      for
        events <- bus.subscribeAll()
        relay = events.evalMap(item => deliver(item).handleErrorWith(logEventError("投递"))).compile.drain
        _ <- Resource.make(relay.start)(_.cancel)
        supervisor <- Supervisor[IO]
        pending <- Resource.eval(Ref.of[IO, Set[AccountId]](Set.empty))
        pendingStatuses <- Resource.eval(Ref.of[IO, Set[AccountId]](Set.empty))
        _ <- runEvery(timing.roster, rosters(supervisor, pendingStatuses))
        _ <- runEvery(timing.ping, pings)
        _ <- runEvery(timing.sweep, sweep(supervisor, pending))
      yield ()
