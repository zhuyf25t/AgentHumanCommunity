package services.realtime.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.objects.*
import services.realtime.utils.PresenceSync
import services.system.api.{APIMessage, Connection, LiveCapable}
import services.system.objects.{CommandError, ConflictReason}
import services.world.api.GetWalkProgressMessage
import services.world.objects.WorldEvent

/** Relay authorized events without ever sending the subscription envelope.
  * Private balance changes fetch a fresh snapshot instead of replaying an old position. */
private[realtime] final case class RelayRealtimeMessage(item: BusItem)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Set[AccountId]]] with LiveCapable:
  private val done: Either[CommandError, Set[AccountId]] = Right(Set.empty)

  override def plan(connection: Connection): IO[Either[CommandError, Set[AccountId]]] =
    def relay(audience: Set[AccountId], event: Event): IO[Either[CommandError, Set[AccountId]]] =
      val frame = ServerFrame.Relay(event)
      connection.afterCommit(realtime.state.get.flatMap { state =>
        audience.toList.flatMap(state.recipients).traverse_(peer => peer.deliver(peer.out.batch(List(frame))))
      }).as(done)

    item match
      case BusItem.Domain(_, Event.World(WorldEvent.GateChanged(_, _))) => IO.pure(done)
      case BusItem.Domain(audience, event) => relay(audience, event)
      case BusItem.AskPosted(owner, ask) => relay(Set(owner), Event.AskPosted(ask))
      case BusItem.AskClosed(owner, id) => relay(Set(owner), Event.AskClosed(id))
      case BusItem.SelfChanged(account) =>
        val retry = Right(Set(account))
        for
          _ <- realtime.lock(connection, account)
          state <- realtime.state.get
          pages <- realtime.now.flatMap(state.spatial(account, _))
          result <- if pages.isEmpty then IO.pure(done)
            else state.published.get(account) match
              case None => IO.pure(retry)
              case Some(gate) =>
                GetWalkProgressMessage(account)(using realtime.world).plan(connection).flatMap {
                  case Left(CommandError.Conflict(ConflictReason.NotInWorld)) =>
                    IO.pure(if gate.presence.scene.isEmpty then done else retry)
                  case Left(error) => IO.pure(Left(error))
                  case Right(walk) if !PresenceSync.matches(account, gate, walk) => IO.pure(retry)
                  case Right(walk) =>
                    connection.afterCommit(pages.traverse_ { case (tab, peer) =>
                      PresenceSync.status(tab, walk).traverse_(status => peer.deliver(peer.out.batch(List(status))))
                    }).as(done)
                }
        yield result
