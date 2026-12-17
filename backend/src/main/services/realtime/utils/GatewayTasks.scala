package services.realtime.utils

import cats.effect.{IO, Ref, Resource}
import cats.effect.std.{QueueSource, Semaphore, Supervisor}
import cats.syntax.all.*
import fs2.Stream
import scala.concurrent.duration.*
import services.identity.objects.AccountId
import services.realtime.api.*
import services.realtime.objects.*
import services.world.api.GetAvatarsMessage

private[realtime] object GatewayTasks:
  private type Request = Set[AccountId] => IO[Unit]
  private type Due = Ref[IO, Map[AccountId, Set[ConnectionId]]]
  private type Pending = Ref[IO, Map[AccountId, Boolean]]

  private def failed(area: String): IO[Unit] = IO.println(s"realtime $area failed")

  private def runEvery(interval: FiniteDuration)(job: IO[Unit]): Resource[IO, Unit] =
    Stream.awakeEvery[IO](interval).evalMap(_ => job.handleErrorWith(_ => failed("timer")))
      .compile.drain.background.void

  private[realtime] def resource(using realtime: RealtimeRuntime): Resource[IO, Unit] =
    for
      events <- Resource.eval(realtime.tx.live(SubscribeRealtimeMessage()).flatMap {
        case Right(resource) => IO.pure(resource)
        case Left(_) => IO.raiseError(new IllegalStateException("Cannot register gateway subscription"))
      }).flatMap(stream => stream)
      supervisor <- Supervisor[IO]
      due <- Resource.eval(Ref.of[IO, Map[AccountId, Set[ConnectionId]]](Map.empty))
      pending <- Resource.eval(Ref.of[IO, Map[AccountId, Boolean]](Map.empty))
      projecting <- Resource.eval(Ref.of[IO, Set[AccountId]](Set.empty))
      permits <- Resource.eval(Semaphore[IO](8L))
      request = (ids: Set[AccountId]) => schedule(ids, due, pending, supervisor, permits)
      _ <- deliver(events, supervisor, request).background
      _ <- runEvery(100.millis)(project(supervisor, projecting, request))
      _ <- runEvery(realtime.rules.wsPingSec.seconds)(ping)
      _ <- runEvery(1.second)(sweep(due, request))
      _ <- refresh(realtime.world.refreshes, request).background
      _ <- refresh(realtime.refresh, request).background
    yield ()

  private[realtime] def deliver(
    events: Stream[IO, BusDelivery], supervisor: Supervisor[IO], request: Request
  )(using realtime: RealtimeRuntime): IO[Unit] =
    def recover(item: BusItem): IO[Unit] = item match
      case BusItem.SelfChanged(id) => request(Set(id))
      case _ =>
        val ids = item match
          case BusItem.Domain(audience, _) => audience
          case BusItem.AskPosted(owner, _) => Set(owner)
          case BusItem.AskClosed(owner, _) => Set(owner)
          case BusItem.SelfChanged(id) => Set(id)
        realtime.state.get.flatMap(state =>
          ids.toList.flatMap(state.recipients).traverse_(_.terminate(Outbox.retry)))

    def relay(item: BusItem): IO[Unit] =
      realtime.tx.live(RelayRealtimeMessage(item)).attempt.flatMap {
        case Right(Right(ids)) => request(ids).whenA(ids.nonEmpty)
        case _ => failed("relay") *> recover(item)
      }

    events.evalMapAccumulate(DroppedCount.zero) { case (seen, delivery) =>
      val lost = delivery.dropped == DroppedCount.max ||
        summon[Ordering[DroppedCount]].gt(delivery.dropped, seen)
      val reset = realtime.state.get.flatMap(_.peers.values.toList.traverse_(_.terminate(Outbox.retry)))
      val next = delivery.item match
        case item: BusItem.SelfChanged => supervisor.supervise(relay(item)).void
        case item => relay(item)
      (reset.whenA(lost) *> next).as(delivery.dropped -> ())
    }.compile.drain

  private[realtime] def project(
    supervisor: Supervisor[IO], pending: Ref[IO, Set[AccountId]], request: Request
  )(using realtime: RealtimeRuntime): IO[Unit] =
    for
      state <- realtime.state.get
      at <- realtime.now
      views <- state.published.toList.filterA { case (id, gate) =>
        if gate.presence.scene.isEmpty then IO.pure(false)
        else state.spatial(id, at).map(_.nonEmpty)
      }
      _ <- realtime.tx.live(GetAvatarsMessage()(using realtime.world)).flatMap {
        case Left(_) => request(views.map(_._1).toSet)
        case Right(avatars) =>
          views.traverse_ { case (id, gate) =>
            val show = realtime.tx.live(ProjectRosterMessage(id, gate.presence.revision, avatars))
              .attempt.flatMap {
                case Right(Right(ids)) => request(ids).whenA(ids.nonEmpty)
                case _ => failed("projection") *> request(Set(id))
              }.guarantee(pending.update(_ - id))
            IO.uncancelable { _ =>
              pending.modify(ids => (ids + id) -> !ids(id)).flatMap { acquired =>
                supervisor.supervise(show).void.onError { case _ => pending.update(_ - id) }.whenA(acquired)
              }
            }
          }
      }.whenA(views.nonEmpty)
    yield ()

  private[realtime] def ping(using realtime: RealtimeRuntime): IO[Unit] =
    realtime.state.get.flatMap(_.peers.values.toList.traverse_(p => p.deliver(p.out.ping())))

  private[realtime] def sweep(due: Due, request: Request)(using realtime: RealtimeRuntime): IO[Unit] =
    for
      state <- realtime.state.get
      at <- realtime.now
      peers <- state.peers.values.toList.filterA(_.active(at))
      _ <- due.set(peers.groupMap(_.account)(_.id).view.mapValues(_.toSet).toMap)
      online <- realtime.tx.live(GetAvatarsMessage()(using realtime.world)).attempt.map {
        case Right(Right(avatars)) => avatars.map(_.accountId).toSet
        case _ => Set.empty[AccountId]
      }
      _ <- request(state.candidates ++ online)
    yield ()

  private[realtime] def refresh(source: QueueSource[IO, AccountId], request: Request): IO[Unit] =
    def drain(acc: Set[AccountId], remaining: Int): IO[Set[AccountId]] =
      if remaining == 0 then IO.pure(acc)
      else source.tryTake.flatMap {
        case Some(id) => drain(acc + id, remaining - 1)
        case None => IO.pure(acc)
      }
    source.take.flatMap(id => drain(Set(id), 255)).flatMap(request)
      .handleErrorWith(_ => failed("refresh")).foreverM.void

  /** At most one sweep for each account. A refresh arriving during the sweep marks
    * the next pass, without registering a second session check. */
  private[realtime] def schedule(
    accounts: Set[AccountId], due: Due, pending: Pending, supervisor: Supervisor[IO], permits: Semaphore[IO]
  )(using realtime: RealtimeRuntime): IO[Unit] =
    def process(id: AccountId): IO[Unit] =
      val run = permits.permit.use { _ =>
        pending.update(_.updated(id, false)) *>
          due.modify(m => (m - id) -> m.getOrElse(id, Set.empty[ConnectionId]))
            .flatMap(ids => realtime.tx.run(SweepPresenceMessage(id, ids)))
      }
      run.attempt.flatMap {
        case Right(Right(_)) =>
          pending.modify { entries =>
            if entries.get(id).contains(true) then entries -> true
            else (entries - id) -> false
          }.flatMap(again => IO.defer(process(id)).whenA(again))
        case _ => failed("sweep") *> IO.sleep(250.millis) *> IO.defer(process(id))
      }

    accounts.toList.traverse_ { id =>
      IO.uncancelable { _ =>
        pending.modify(m => m.updated(id, true) -> !m.contains(id)).flatMap { start =>
          val release = pending.update(_ - id)
          supervisor.supervise(process(id).onCancel(release)).void
            .onError { case _ => release }.whenA(start)
        }
      }
    }
