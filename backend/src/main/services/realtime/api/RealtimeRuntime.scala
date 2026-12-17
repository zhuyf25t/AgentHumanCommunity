package services.realtime.api

import cats.effect.{Clock, IO, Ref, Resource}
import cats.effect.std.Queue
import cats.syntax.all.*
import services.identity.objects.{AccountId, SessionToken}
import services.realtime.objects.{ConnectionId, PilotLeaseId}
import services.realtime.utils.{EventBus, GatewayState, GatewayTasks, Peer}
import services.system.api.{ArtRuntime, Connection, KeyedLocks, Transactions}
import services.system.objects.{LocalKey, Timestamp}
import services.world.api.WorldRuntime
import services.world.objects.GameRules

/** One connection index and event order per application process. */
final class RealtimeRuntime private[realtime] (
  private[realtime] val world: WorldRuntime,
  private[realtime] val tx: Transactions,
  private[realtime] val rules: GameRules,
  private[realtime] val state: Ref[IO, GatewayState],
  private[realtime] val bus: EventBus,
  private[realtime] val now: IO[Timestamp],
  private[realtime] val refresh: Queue[IO, AccountId],
  private[realtime] val opening: Ref[IO, Map[ConnectionId, Peer]],
  private val art: ArtRuntime,
  private val locks: KeyedLocks[AccountId],
  private val held: LocalKey[Ref[IO, Set[AccountId]]]
):
  def boundTo(account: AccountId, lease: PilotLeaseId, session: SessionToken): IO[Boolean] =
    state.get.flatMap(_.pilot(account, lease).filter(_.matches(session)) match
      case None => IO.pure(false)
      case Some(peer) => now.flatMap(peer.active)
    )

  def disconnect(session: SessionToken): IO[Unit] =
    // Inspect registrations first. A tab leaving this map already appears in the
    // committed index, and a later arrival must first recheck the revoked session.
    opening.get.flatMap { pending =>
      state.get.flatMap { current =>
        (pending ++ current.peers).valuesIterator.filter(_.matches(session)).toList.traverse_ { peer =>
          peer.invalidate *> refresh.tryOffer(peer.account).void
        }
      }
    }

  private[realtime] def lock(connection: Connection, account: AccountId): IO[Unit] =
    art.pin(connection) *> lockOnly(connection, account)

  private[realtime] def lockOnly(connection: Connection, account: AccountId): IO[Unit] =
    connection.once(held, Resource.eval(Ref.of[IO, Set[AccountId]](Set.empty))).flatMap { seen =>
      seen.get.flatMap(keys =>
        (connection.hold(locks.hold(account)) *> seen.update(_ + account)).unlessA(keys.contains(account)))
    }

object RealtimeRuntime:
  def resource(using world: WorldRuntime, tx: Transactions, art: ArtRuntime): Resource[IO, RealtimeRuntime] =
    for
      state <- Resource.eval(Ref.of[IO, GatewayState](GatewayState.empty))
      locks <- Resource.eval(KeyedLocks.create[AccountId])
      queue <- Resource.eval(Queue.bounded[IO, AccountId](4096))
      opening <- Resource.eval(Ref.of[IO, Map[ConnectionId, Peer]](Map.empty))
      bus <- EventBus.resource
      runtime = new RealtimeRuntime(world, tx, world.gameRules, state, bus,
        Clock[IO].realTimeInstant.map(Timestamp.fromInstant), queue, opening, art, locks, LocalKey.fresh())
      _ <- GatewayTasks.resource(using runtime)
      _ <- Resource.onFinalize(state.get.flatMap(_.peers.values.toList.traverse_(_.invalidate)))
      _ <- Resource.onFinalize(opening.get.flatMap(_.values.toList.traverse_(_.invalidate)))
    yield runtime
