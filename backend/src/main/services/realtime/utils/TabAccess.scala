package services.realtime.utils

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.api.RealtimeRuntime
import services.realtime.objects.*
import services.system.api.Connection
import services.system.objects.{CommandError, ForbiddenReason}

private[realtime] object TabAccess:
  private[realtime] val denied: CommandError = CommandError.Forbidden(ForbiddenReason.Pilot)

  private[realtime] def current(
    account: AccountId, id: ConnectionId, revision: TabRevision, expected: TabRole
  )(using realtime: RealtimeRuntime): IO[Either[CommandError, Peer]] =
    realtime.state.get.flatMap { state =>
      val tab = Tab(id, PageKind.World, expected, revision)
      if !state.tabs(account).tabs.contains(tab) ||
        (expected == TabRole.Pilot && !state.leases.contains(id))
      then IO.pure(Left(denied))
      else state.peers.get(id).filter(_.account == account) match
        case None => IO.pure(Left(denied))
        case Some(peer) => realtime.now.flatMap(peer.active).map(ok => Either.cond(ok, peer, denied))
    }

  private[realtime] def guard(
    connection: Connection, peer: Peer, revision: TabRevision, role: TabRole
  )(using realtime: RealtimeRuntime): IO[Unit] =
    connection.beforeCommit(current(peer.account, peer.id, revision, role).map(_.void))
