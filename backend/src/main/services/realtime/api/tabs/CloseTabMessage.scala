package services.realtime.api

import cats.effect.IO
import cats.syntax.all.*
import services.identity.objects.AccountId
import services.realtime.objects.ConnectionId
import services.realtime.utils.{PresenceSync, TabPolicy}
import services.system.api.{APIMessage, Connection}
import services.system.objects.CommandError

/** Idempotent release, independent from the network side that terminated first. */
private[realtime] final case class CloseTabMessage(account: AccountId, id: ConnectionId)
    (using realtime: RealtimeRuntime) extends APIMessage[Either[CommandError, Unit]]:
  override def plan(connection: Connection): IO[Either[CommandError, Unit]] =
    realtime.lock(connection, account) *> realtime.state.get.flatMap { state =>
      state.peers.get(id).filter(_.account == account) match
        case None => IO.pure(Right(()))
        case Some(peer) =>
          val before = state.tabs(account)
          peer.invalidate *> realtime.now.flatMap { at =>
            PresenceSync.reconcile(connection, account, before, TabPolicy.close(before, id), at, None)
              .map(_.void)
          }
    }
