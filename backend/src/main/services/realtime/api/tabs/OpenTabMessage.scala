package services.realtime.api

import cats.data.EitherT
import cats.effect.IO
import services.realtime.objects.*
import services.realtime.utils.{GatewayState, Peer, PresenceSync, TabPolicy}
import services.system.api.{APIMessage, Connection}
import services.system.objects.{CommandError, Timestamp}

/** Revalidate the original human login in the registration transaction. */
private[realtime] final case class OpenTabMessage(peer: Peer, page: PageKind)(using realtime: RealtimeRuntime)
    extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    val account = peer.account
    val verify = IO.monotonic.flatMap(started => peer.expiry(connection).flatMap {
      case None => peer.invalidate
      case Some(expires) => peer.confirm(started, expires)
    })
    val auth = realtime.now.flatMap(peer.active).map(ok => Either.cond(ok, (), CommandError.Unauthenticated))
    (for
      _ <- EitherT.liftF[IO, CommandError, Unit](realtime.lock(connection, account) *> verify)
      _ <- EitherT(auth)
      state <- EitherT.liftF[IO, CommandError, GatewayState](realtime.state.get)
      now <- EitherT.liftF[IO, CommandError, Timestamp](realtime.now)
      _ <- EitherT.cond[IO](!state.peers.contains(peer.id), (), CommandError.Unauthenticated)
      before = state.tabs(account)
      gate <- EitherT(PresenceSync.read(connection, account, before, now))
      next = TabPolicy.open(before, peer.id, page, PresenceSync.mode(gate))
      _ <- EitherT(PresenceSync.reconcile(connection, account, before, next, now, Some(peer)))
      _ <- EitherT.liftF[IO, CommandError, Unit](connection.beforeCommit(auth))
    yield ()).value
